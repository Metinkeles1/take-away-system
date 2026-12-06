"use server";

import { revalidatePath } from "next/cache";
import { connectDB } from "@/lib/mongodb";
import OrderModel from "@/models/Order";
import CollectionTaskModel from "@/models/CollectionTask";
import { notifyOrdersChanged } from "@/lib/pusher/server";
import { generateId } from "@/lib/orders/factory";
import { applyCollection, openOrderIdsByPhone } from "@/lib/orders/collections";
import { getOpenAccountsByPhone } from "@/lib/orders/openAccounts";
import { getAddressBook, geoForCustomer } from "@/lib/customers/geoByPhone";
import { istanbulDayStart } from "@/lib/datetime";
import type {
  CollectionTaskEvent,
  CollectionTaskView,
  GeoPoint,
  MealCardBrand,
  Order,
  PaymentMethod,
} from "@/types";

// ─── Tahsilat görevleri ──────────────────────────────────────────────────────
// Panel "Kuryeyle tahsil et" der → kurye ekranına sipariş olmayan bir tahsilat
// kartı düşer. Kurye yola çıkar, kapıda ödemeyi alır (ya da alamaz). Her adım
// zamanıyla birlikte görevin events[] listesine yazılır; para kasaya teslim
// edilene kadar kuryedeki para dökümünde görünür.

const ACTIVE = ["pending", "on-the-way"] as const;
const PANEL = "Panel";
type Result<T = object> = { ok: true } & T | { ok: false; error: string };

const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : undefined);
const minutesBetween = (a: Date, b: Date) =>
  Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));

function event(type: CollectionTaskEvent["type"], by?: string, note?: string) {
  return { type, at: new Date(), by: by?.trim() || undefined, note: note?.trim() || undefined };
}

type TaskDoc = {
  id: string;
  kind?: "task" | "door";
  status: CollectionTaskView["status"];
  customer: CollectionTaskView["customer"];
  expectedAmount: number;
  orderIds?: string[];
  note?: string;
  courier?: string;
  createdAt: Date;
  startedAt?: Date;
  collectedAt?: Date;
  failedAt?: Date;
  cancelledAt?: Date;
  failReason?: string;
  collectedAmount?: number;
  payment?: { method: PaymentMethod; mealCardBrand?: MealCardBrand };
  durationMin?: number;
  tripMin?: number;
  events?: { type: CollectionTaskEvent["type"]; at: Date; by?: string; note?: string }[];
  handedOverAt?: Date;
};

function toView(d: TaskDoc): CollectionTaskView {
  const c = d.customer;
  return {
    id: d.id,
    kind: d.kind ?? "task",
    status: d.status,
    customer: {
      name: c.name,
      phone: c.phone,
      address: c.address ?? undefined,
      addressDetail: c.addressDetail ?? undefined,
      district: c.district ?? undefined,
      geo:
        c.geo && typeof c.geo.lat === "number" && typeof c.geo.lng === "number"
          ? { lat: c.geo.lat, lng: c.geo.lng, accuracy: c.geo.accuracy ?? undefined }
          : undefined,
    },
    expectedAmount: d.expectedAmount,
    note: d.note ?? undefined,
    courier: d.courier ?? undefined,
    createdAt: new Date(d.createdAt).toISOString(),
    startedAt: iso(d.startedAt),
    collectedAt: iso(d.collectedAt),
    failedAt: iso(d.failedAt),
    cancelledAt: iso(d.cancelledAt),
    failReason: d.failReason ?? undefined,
    collectedAmount: d.collectedAmount ?? undefined,
    payment: d.payment
      ? { method: d.payment.method, mealCardBrand: d.payment.mealCardBrand ?? undefined }
      : undefined,
    durationMin: d.durationMin ?? undefined,
    tripMin: d.tripMin ?? undefined,
    orderIds: d.orderIds ?? [],
    events: (d.events ?? []).map((e) => ({
      type: e.type,
      at: new Date(e.at).toISOString(),
      by: e.by ?? undefined,
      note: e.note ?? undefined,
    })),
    handedOverAt: iso(d.handedOverAt),
  };
}

async function changed() {
  revalidatePath("/open-accounts");
  await notifyOrdersChanged("collection-task");
}

// ─── Panel: görev oluştur ────────────────────────────────────────────────────
// Telefon, açık hesap listesindeki müşterinin numarasıdır. Müşteri bilgisi ve
// tutar sunucuda en güncel açık siparişlerden türetilir (client'a güvenilmez).
export async function createCollectionTask(input: {
  phone: string;
  note?: string;
}): Promise<Result<{ task: CollectionTaskView }>> {
  try {
    const phone = input.phone?.trim();
    if (!phone) return { ok: false, error: "Müşteri telefonu yok" };
    await connectDB();

    const active = await CollectionTaskModel.findOne({
      "customer.phone": phone,
      status: { $in: ACTIVE },
    })
      .select("courier status")
      .lean();
    if (active) {
      return {
        ok: false,
        error: active.courier
          ? `Bu müşteri için ${active.courier} zaten tahsilatta`
          : "Bu müşteri için bekleyen bir tahsilat görevi zaten var",
      };
    }

    const summary = (await getOpenAccountsByPhone([phone])).get(phone);
    if (!summary || summary.total <= 0) return { ok: false, error: "Müşterinin açık hesabı yok" };

    // Adres: en son açık siparişin adresi (summary en yeni önce sıralı).
    const latest = (await OrderModel.findOne({ id: summary.orders[0].id })
      .select("customer")
      .lean()) as unknown as { customer: Order["customer"] } | null;
    const cust = latest?.customer;
    if (!cust) return { ok: false, error: "Müşteri bilgisi bulunamadı" };
    const book = await getAddressBook([phone]);
    const geo: GeoPoint | undefined = cust.geo ?? geoForCustomer(book, cust);

    const doc = await CollectionTaskModel.create({
      id: generateId(),
      kind: "task",
      status: "pending",
      customer: {
        name: cust.name,
        phone,
        address: cust.address,
        addressDetail: cust.addressDetail,
        district: cust.district,
        geo,
      },
      expectedAmount: Math.round(summary.total * 100) / 100,
      orderIds: summary.orders.map((o) => o.id),
      note: input.note?.trim() || undefined,
      createdBy: PANEL,
      events: [event("created", PANEL, input.note)],
    });

    await changed();
    return { ok: true, task: toView(doc.toObject() as unknown as TaskDoc) };
  } catch (error) {
    console.error("[createCollectionTask]", error);
    return { ok: false, error: "Tahsilat görevi oluşturulamadı" };
  }
}

// ─── Kurye panosu: aktif görevler (canlı borçla) ─────────────────────────────
// Görev açıkken borç panelden kapatılırsa kurye boşuna gitmesin: kalan 0 ise
// görev "kapandı" olarak düşer.
export async function getActiveCollectionTasks(): Promise<CollectionTaskView[]> {
  try {
    await connectDB();
    const docs = (await CollectionTaskModel.find({ status: { $in: ACTIVE } })
      .sort({ createdAt: 1 })
      .lean()) as unknown as TaskDoc[];
    if (docs.length === 0) return [];

    const dueByPhone = await getOpenAccountsByPhone(docs.map((d) => d.customer.phone));
    const out: CollectionTaskView[] = [];
    const closedIds: string[] = [];
    for (const d of docs) {
      const s = dueByPhone.get(d.customer.phone);
      if (!s || s.total <= 0.001) {
        closedIds.push(d.id);
        continue;
      }
      out.push({
        ...toView(d),
        due: Math.round(s.total * 100) / 100,
        dueOrders: [...s.orders].reverse(), // en eski önce
      });
    }
    if (closedIds.length) {
      await CollectionTaskModel.updateMany(
        { id: { $in: closedIds }, status: { $in: ACTIVE } },
        {
          $set: { status: "cancelled", cancelledAt: new Date() },
          $push: { events: event("closed", PANEL, "Borç başka yoldan kapandı") },
        },
      );
    }
    return out;
  } catch (error) {
    console.error("[getActiveCollectionTasks]", error);
    return [];
  }
}

// ─── Panel: tahsilat kayıtları ───────────────────────────────────────────────
export type CollectionLogPeriod = "today" | "week" | "month" | "all";

export async function getCollectionTasks(
  period: CollectionLogPeriod = "today",
): Promise<CollectionTaskView[]> {
  try {
    await connectDB();
    const cutoff =
      period === "today"
        ? istanbulDayStart()
        : period === "week"
          ? new Date(Date.now() - 7 * 86_400_000)
          : period === "month"
            ? new Date(Date.now() - 30 * 86_400_000)
            : null;
    const docs = (await CollectionTaskModel.find(
      cutoff
        ? { $or: [{ status: { $in: ACTIVE } }, { updatedAt: { $gte: cutoff } }] }
        : {},
    )
      .sort({ createdAt: -1 })
      .limit(300)
      .lean()) as unknown as TaskDoc[];
    return docs.map(toView);
  } catch (error) {
    console.error("[getCollectionTasks]", error);
    return [];
  }
}

// ─── Kurye: yola çıktım ──────────────────────────────────────────────────────
export async function startCollectionTask(id: string, courier: string): Promise<Result> {
  try {
    const name = courier?.trim();
    if (!name) return { ok: false, error: "Kurye adı gerekli" };
    await connectDB();
    const now = new Date();
    const res = await CollectionTaskModel.updateOne(
      {
        id,
        $or: [{ status: "pending" }, { status: "on-the-way", courier: name }],
      },
      {
        $set: { status: "on-the-way", courier: name, startedAt: now },
        $push: { events: event("started", name) },
      },
    );
    if (res.matchedCount === 0) {
      const cur = await CollectionTaskModel.findOne({ id }).select("status courier").lean();
      if (!cur) return { ok: false, error: "Görev bulunamadı" };
      if (cur.status === "on-the-way") return { ok: false, error: `Bu tahsilat ${cur.courier ?? "başka kurye"}de` };
      return { ok: false, error: "Görev artık açık değil" };
    }
    await changed();
    return { ok: true };
  } catch (error) {
    console.error("[startCollectionTask]", error);
    return { ok: false, error: "Kaydedilemedi" };
  }
}

// Kurye vazgeçti → görev tekrar beklemeye (başka kurye alabilir).
export async function releaseCollectionTask(id: string, courier: string): Promise<Result> {
  try {
    const name = courier?.trim();
    await connectDB();
    const res = await CollectionTaskModel.updateOne(
      { id, status: "on-the-way", ...(name ? { courier: name } : {}) },
      {
        $set: { status: "pending" },
        $unset: { courier: 1, startedAt: 1 },
        $push: { events: event("released", name) },
      },
    );
    if (res.matchedCount === 0) return { ok: false, error: "Görev bırakılamadı" };
    await changed();
    return { ok: true };
  } catch (error) {
    console.error("[releaseCollectionTask]", error);
    return { ok: false, error: "Kaydedilemedi" };
  }
}

// ─── Kurye: tahsil edildi ────────────────────────────────────────────────────
// Tutar müşterinin GÜNCEL açık hesaplarına en eskiden başlayarak dağıtılır.
// Kısmi tahsilatta kalan borç açık hesapta durur.
export async function completeCollectionTask(input: {
  id: string;
  courier: string;
  method: PaymentMethod;
  mealCardBrand?: MealCardBrand;
  amount?: number;
  note?: string;
}): Promise<Result<{ applied: number; remaining: number }>> {
  try {
    const name = input.courier?.trim();
    if (!name) return { ok: false, error: "Kurye adı gerekli" };
    if (input.amount != null && !(input.amount > 0)) return { ok: false, error: "Tutar geçersiz" };
    await connectDB();

    const now = new Date();
    // Önce görevi kilitle (çift dokunuş / iki kurye aynı anda) — durum
    // "collected" yazılır; tahsilat işlenemezse geri alınır.
    const prev = (await CollectionTaskModel.findOneAndUpdate(
      {
        id: input.id,
        $or: [
          { status: "pending" },
          { status: "on-the-way", courier: name },
        ],
      },
      { $set: { status: "collected", collectedAt: now, courier: name } },
    ).lean()) as unknown as TaskDoc | null;
    if (!prev) {
      const cur = await CollectionTaskModel.findOne({ id: input.id }).select("status courier").lean();
      if (!cur) return { ok: false, error: "Görev bulunamadı" };
      if (cur.status === "on-the-way") return { ok: false, error: `Bu tahsilat ${cur.courier ?? "başka kurye"}de` };
      if (cur.status === "collected") return { ok: false, error: "Bu tahsilat zaten kaydedildi" };
      return { ok: false, error: "Görev artık açık değil" };
    }

    const ids = await openOrderIdsByPhone(prev.customer.phone);
    const payment = { method: input.method, mealCardBrand: input.mealCardBrand };
    const res = ids.length
      ? await applyCollection({
          ids,
          payment,
          amount: input.amount,
          note: input.note,
          courier: name,
          taskId: input.id,
        })
      : { ok: false as const, error: "Müşterinin açık hesabı kalmamış", applied: 0, closed: 0, orderIds: [] };

    if (!res.ok) {
      await CollectionTaskModel.updateOne(
        { id: input.id },
        {
          $set: { status: prev.status, courier: prev.courier },
          $unset: { collectedAt: 1 },
        },
      );
      return { ok: false, error: res.error ?? "Tahsilat işlenemedi" };
    }

    const left = (await getOpenAccountsByPhone([prev.customer.phone])).get(prev.customer.phone);
    const remaining = Math.round((left?.total ?? 0) * 100) / 100;
    const startedAt = prev.startedAt ? new Date(prev.startedAt) : undefined;
    const noteParts = [
      remaining > 0 ? `Kısmi — kalan ${remaining.toLocaleString("tr-TR")} ₺` : "",
      input.note?.trim() ?? "",
    ].filter(Boolean);

    await CollectionTaskModel.updateOne(
      { id: input.id },
      {
        $set: {
          collectedAmount: res.applied,
          payment,
          orderIds: res.orderIds,
          durationMin: minutesBetween(new Date(prev.createdAt), now),
          ...(startedAt ? { tripMin: minutesBetween(startedAt, now) } : {}),
          // Nakit/kart dışı (IBAN, yemek kartı) para kuryeye gelmez.
          ...(input.method === "cash" || input.method === "card" ? {} : { handedOverAt: now }),
        },
        $push: { events: event("collected", name, noteParts.join(" · ")) },
      },
    );

    revalidatePath("/gun-sonu");
    await changed();
    return { ok: true, applied: res.applied, remaining };
  } catch (error) {
    console.error("[completeCollectionTask]", error);
    return { ok: false, error: "Tahsilat kaydedilemedi" };
  }
}

// ─── Kurye: alınamadı ────────────────────────────────────────────────────────
export async function failCollectionTask(input: {
  id: string;
  courier: string;
  reason?: string;
}): Promise<Result> {
  try {
    const name = input.courier?.trim();
    const reason = input.reason?.trim();
    if (!name) return { ok: false, error: "Kurye adı gerekli" };
    await connectDB();
    const now = new Date();
    const res = await CollectionTaskModel.updateOne(
      {
        id: input.id,
        $or: [{ status: "pending" }, { status: "on-the-way", courier: name }],
      },
      {
        $set: { status: "failed", failedAt: now, courier: name, ...(reason ? { failReason: reason } : {}) },
        $push: { events: event("failed", name, reason) },
      },
    );
    if (res.matchedCount === 0) return { ok: false, error: "Görev artık açık değil" };
    await changed();
    return { ok: true };
  } catch (error) {
    console.error("[failCollectionTask]", error);
    return { ok: false, error: "Kaydedilemedi" };
  }
}

// ─── Panel: görevi iptal et ──────────────────────────────────────────────────
export async function cancelCollectionTask(id: string, note?: string): Promise<Result> {
  try {
    await connectDB();
    const res = await CollectionTaskModel.updateOne(
      { id, status: { $in: ACTIVE } },
      {
        $set: { status: "cancelled", cancelledAt: new Date() },
        $push: { events: event("cancelled", PANEL, note) },
      },
    );
    if (res.matchedCount === 0) return { ok: false, error: "Görev artık açık değil" };
    await changed();
    return { ok: true };
  } catch (error) {
    console.error("[cancelCollectionTask]", error);
    return { ok: false, error: "İptal edilemedi" };
  }
}
