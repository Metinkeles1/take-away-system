import "server-only";
import OrderModel from "@/models/Order";
import CollectionTaskModel from "@/models/CollectionTask";
import { generateId } from "@/lib/orders/factory";
import { phoneKey } from "@/lib/utils";
import type { PaymentInfo, PaymentRecord } from "@/types";

// Açık hesaba tahsilat dağıtımı — panel (toplu tahsilat) ve kurye (tahsilat
// görevi / kapıda eski borç) aynı kuralla işler: tutar EN ESKİ borçtan başlayarak
// dağıtılır, her siparişe kendi payı kadar tahsilat kaydı düşer, kalanı biten
// sipariş "paid" olur. Kısmi kalan son siparişte açık kalır.
//
// Siparişlerin handedOverAt'i her durumda doldurulur: panel tahsilatında para
// zaten kasada; kurye tahsilatında para CollectionTask üzerinden "kuryedeki
// para"ya yazılır (sipariş üzerinden ikinci kez sayılmasın).

export interface ApplyCollectionInput {
  ids: string[];
  payment: PaymentInfo;
  amount?: number; // verilmezse kalanların tamamı
  note?: string;
  courier?: string;
  taskId?: string;
}

export interface ApplyCollectionResult {
  ok: boolean;
  error?: string;
  applied: number; // gerçekten tahsil edilen tutar
  closed: number; // tamamen kapanan sipariş sayısı
  orderIds: string[]; // tahsilat düşen siparişler
}

export async function applyCollection(input: ApplyCollectionInput): Promise<ApplyCollectionResult> {
  const fail = (error: string): ApplyCollectionResult => ({
    ok: false,
    error,
    applied: 0,
    closed: 0,
    orderIds: [],
  });
  if (input.ids.length === 0) return fail("Sipariş seçilmedi");

  const docs = (await OrderModel.find({
    id: { $in: input.ids },
    paymentStatus: "open",
    status: { $ne: "cancelled" },
  })
    .select("id total paidAmount customer.phone createdAt")
    .sort({ createdAt: 1 })
    .lean()) as unknown as {
    id: string;
    total: number;
    paidAmount?: number;
    customer: { phone: string };
  }[];
  if (docs.length === 0) return fail("Açık hesap bulunamadı");

  // Güvenlik: tek tahsilat yalnız TEK müşterinin hesaplarına uygulanır.
  const phones = new Set(docs.map((d) => phoneKey(d.customer.phone)));
  if (phones.size > 1) return fail("Siparişler farklı müşterilere ait");

  const totalRemaining = docs.reduce(
    (s, d) => s + Math.max(0, d.total - (d.paidAmount ?? 0)),
    0,
  );
  let left =
    input.amount == null
      ? totalRemaining
      : Math.min(Math.max(0, input.amount), totalRemaining);
  if (left <= 0) return fail("Geçersiz tahsilat tutarı");

  const now = new Date();
  const note = input.note?.trim() || undefined;
  const courier = input.courier?.trim() || undefined;
  let applied = 0;
  let closed = 0;
  const touched: string[] = [];

  for (const d of docs) {
    if (left <= 0.001) break;
    const already = d.paidAmount ?? 0;
    const remaining = Math.max(0, d.total - already);
    const pay = Math.min(remaining, left);
    if (pay <= 0) continue;
    left -= pay;
    applied += pay;
    touched.push(d.id);

    const newPaid = already + pay;
    const fullyPaid = newPaid >= d.total - 0.001;
    const record: PaymentRecord = {
      amount: pay,
      method: input.payment.method,
      mealCardBrand: input.payment.mealCardBrand,
      at: now,
      note,
      courier,
      taskId: input.taskId,
    };
    const set: Record<string, unknown> = { paidAmount: newPaid };
    if (fullyPaid) {
      set.paymentStatus = "paid";
      set.paidAt = now;
      set.payment = input.payment;
      set.handedOverAt = now;
      closed++;
    }
    // paymentStatus koşulu: aynı anda başka ekrandan kapatıldıysa üstüne yazma.
    await OrderModel.updateOne(
      { id: d.id, paymentStatus: "open" },
      { $push: { payments: record }, $set: set },
    );
  }

  return { ok: true, applied: Math.round(applied * 100) / 100, closed, orderIds: touched };
}

// Telefona ait açık (iptal edilmemiş) siparişlerin id'leri, en eski önce.
export async function openOrderIdsByPhone(phone: string): Promise<string[]> {
  const docs = await OrderModel.find({
    "customer.phone": phone,
    paymentStatus: "open",
    status: { $ne: "cancelled" },
  })
    .select("id")
    .sort({ createdAt: 1 })
    .lean();
  return docs.map((d) => (d as unknown as { id: string }).id);
}

// ─── Kapıda tahsilat (sipariş teslimiyle) ────────────────────────────────────
// Kurye bir siparişi "Ödeme Alındı" ile teslim ederken iki durumda borç tahsil
// edilmiş olur:
//  • teslim edilen siparişin KENDİSİ açık hesaptı (önceden açık hesaba yazılmış,
//    tahsil için tekrar kuryeye verilmiş) — eskiden bu durumda sipariş açık
//    hesapta kalıyordu;
//  • kurye "eski borçları da aldım" dedi (includeOld).
// Tahsilat siparişlere dağıtılır ve kind "door" bir CollectionTask olarak
// kaydedilir: kim, ne zaman, ne kadar, hangi yöntemle — ve para kuryede görünür.
export async function collectAtDoor(input: {
  orderId: string;
  courier?: string;
  includeOld: boolean;
}): Promise<{ ok: boolean; error?: string; applied: number }> {
  const order = (await OrderModel.findOne({ id: input.orderId })
    .select("id paymentStatus payment customer")
    .lean()) as unknown as {
    id: string;
    paymentStatus?: string;
    payment?: PaymentInfo;
    customer?: {
      name: string;
      phone: string;
      address?: string;
      addressDetail?: string;
      district?: string;
      geo?: { lat: number; lng: number; accuracy?: number };
    };
  } | null;
  if (!order?.customer?.phone) return { ok: true, applied: 0 };

  const ids = input.includeOld
    ? await openOrderIdsByPhone(order.customer.phone)
    : order.paymentStatus === "open"
      ? [order.id]
      : [];
  if (ids.length === 0) return { ok: true, applied: 0 };

  const method = order.payment?.method && order.payment.method !== "online" ? order.payment.method : "cash";
  const payment: PaymentInfo = { method, mealCardBrand: order.payment?.mealCardBrand };
  const courier = input.courier?.trim() || undefined;
  const taskId = generateId();

  const res = await applyCollection({ ids, payment, courier, taskId });
  if (!res.ok || res.applied <= 0) return { ok: res.ok, error: res.error, applied: 0 };

  const now = new Date();
  const c = order.customer;
  await CollectionTaskModel.create({
    id: taskId,
    kind: "door",
    status: "collected",
    customer: {
      name: c.name,
      phone: c.phone,
      address: c.address,
      addressDetail: c.addressDetail,
      district: c.district,
      geo: c.geo,
    },
    expectedAmount: res.applied,
    collectedAmount: res.applied,
    orderIds: res.orderIds,
    payment: { method: payment.method, mealCardBrand: payment.mealCardBrand },
    courier,
    collectedAt: now,
    ...(method === "cash" || method === "card" ? {} : { handedOverAt: now }),
    events: [
      {
        type: "collected",
        at: now,
        by: courier,
        note: input.includeOld ? "Sipariş teslimiyle eski borç alındı" : "Açık hesap siparişi kapıda tahsil edildi",
      },
    ],
  });
  return { ok: true, applied: res.applied };
}
