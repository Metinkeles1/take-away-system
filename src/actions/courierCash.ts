"use server";

import { revalidatePath } from "next/cache";
import { connectDB } from "@/lib/mongodb";
import OrderModel from "@/models/Order";
import TrendyolOrderModel from "@/models/TrendyolOrder";
import YemeksepetiOrderModel from "@/models/YemeksepetiOrder";
import MigrosOrderModel from "@/models/MigrosOrder";
import CollectionTaskModel from "@/models/CollectionTask";
import { ysMoney } from "@/lib/yemeksepeti/money";
import CashHandoverModel from "@/models/CashHandover";
import SettingModel from "@/models/Setting";
import { notifyOrdersChanged } from "@/lib/pusher/server";
import { istanbulDayStart } from "@/lib/datetime";
import { generateId } from "@/lib/orders/factory";
import { paymentParts } from "@/lib/orders/paymentSplit";
import { type PaymentInfo } from "@/types";

// ─── Kuryedeki para ─────────────────────────────────────────────────────────
// Kapıda alınan (nakit + kapıda kart) ve henüz kasaya teslim edilmemiş para,
// kurye bazında. Kaynaklar: yerel siparişler (Order) + kurye ekranından teslim
// edilen Trendyol "kapıda ödeme" paketleri (TrendyolOrder arşivi).
// Açık hesaba yazılan siparişler dahil değil (para alınmadı).

const ALERT_KEY = "cashAlert";
const START_KEY = "cashHandoverStartAt";
const TRANSFER_START_KEY = "transferCheckStartAt";
// Kurye adı yazılmadan teslim edilen siparişler bu anahtarla gruplanır.
const UNASSIGNED = "";

export interface CashAlertSettings {
  amount: number; // kuryedeki nakit bu tutarı geçince uyar (TL)
  minutes: number; // en eski teslim edilmemiş para bu süreyi geçince uyar (dk)
}

const DEFAULT_ALERT: CashAlertSettings = { amount: 1500, minutes: 120 };

export interface CourierCashOrder {
  // "collection": açık hesap tahsilatı (kurye kapıda eski borcu aldı).
  source: "manual" | "trendyol" | "yemeksepeti" | "migros" | "collection";
  ref: string; // CollectionTask.id | Order.id | TrendyolOrder.orderNumber | YemeksepetiOrder.orderId | MigrosOrder.orderId
  orderNumber: string;
  // Nakit payı varsa "cash" (uyarı/filtre için); yoksa en büyük kapıda parça.
  method: "cash" | "card" | "iban" | "meal_card";
  amount: number; // kontrol edilecek toplam = cash + card + iban + mealCard
  cash: number;
  card: number;
  // Kasaya değil hesaba gelen paylar (yalnız panel siparişi). Yönetici IBAN'ın
  // hesaba, yemek kartının slipe geçtiğini burada görüp "Aldım" ile onaylar.
  iban?: number;
  mealCard?: number;
  split: boolean; // bölünmüş ödeme (300 nakit + 100 kart)
  deliveredAt: string; // ISO
  customer: string;
}

export interface CourierCashRow {
  courier: string; // "" = kurye belirtilmemiş
  cash: number;
  card: number;
  iban: number;
  mealCard: number;
  orderCount: number;
  oldestAt: string; // ISO — en eski teslim edilmemiş siparişin teslim anı
  orders: CourierCashOrder[];
}

export interface CashHandoverRecord {
  id: string;
  courier: string;
  expectedCash: number;
  expectedCard: number;
  expectedIban: number;
  expectedMealCard: number;
  orderCount: number;
  countedCash: number | null;
  cashDiff: number;
  note?: string;
  at: string; // ISO
}

export interface CourierCashState {
  rows: CourierCashRow[];
  alert: CashAlertSettings;
  totalCash: number;
  totalCard: number;
  totalIban: number;
  totalMealCard: number;
}

// Takibin başladığı an. İlk kullanımda o günün başına sabitlenir; böylece
// geçmişteki (zaten teslim edilmiş) siparişler "kuryede" görünmez.
// IBAN / yemek kartı kontrolü ayrı anahtarla başlar: özellik açılmadan önceki
// (kimsenin onaylamadığı) eski siparişler ekrana yığılmasın.
async function trackingStart(key: string = START_KEY): Promise<Date> {
  const doc = await SettingModel.findOneAndUpdate(
    { key },
    { $setOnInsert: { value: istanbulDayStart().toISOString() } },
    { upsert: true, returnDocument: "after" },
  )
    .select("value")
    .lean();
  const raw = (doc as unknown as { value?: string })?.value;
  const d = raw ? new Date(raw) : istanbulDayStart();
  return Number.isNaN(d.getTime()) ? istanbulDayStart() : d;
}

async function readAlert(): Promise<CashAlertSettings> {
  const doc = await SettingModel.findOne({ key: ALERT_KEY }).select("value").lean();
  const v = (doc as unknown as { value?: Partial<CashAlertSettings> })?.value;
  const amount = Number(v?.amount);
  const minutes = Number(v?.minutes);
  return {
    amount: Number.isFinite(amount) && amount > 0 ? amount : DEFAULT_ALERT.amount,
    minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_ALERT.minutes,
  };
}

// Teslim edilmemiş siparişler — courier verilirse yalnız o kurye.
type PendingOrder = CourierCashOrder & { courier: string };

async function pendingOrders(courier?: string): Promise<PendingOrder[]> {
  const [start, transferStart] = await Promise.all([trackingStart(), trackingStart(TRANSFER_START_KEY)]);
  const courierFilter =
    courier === undefined
      ? {}
      : courier === UNASSIGNED
        ? { courier: { $in: [null, ""] } }
        : { courier };

  const [manual, trendyol, ys, mg, collections] = await Promise.all([
    OrderModel.find({
      status: "delivered",
      source: { $ne: "trendyol" },
      // Bölünmüş ödemede nakit/kart parçası olan siparişler de kuryededir.
      // Panel siparişinin IBAN / yemek kartı payı da burada kontrol edilir
      // (bkz. CourierCashOrder.iban); platformların yemek kartını platform öder.
      $or: [
        { "payment.method": { $in: ["cash", "card"] } },
        { "payment.split.method": { $in: ["cash", "card"] } },
        {
          source: "manual",
          deliveredAt: { $gte: transferStart },
          $or: [
            { "payment.method": { $in: ["iban", "meal_card"] } },
            { "payment.split.method": { $in: ["iban", "meal_card"] } },
          ],
        },
      ],
      paymentStatus: { $ne: "open" },
      // Panelden tahsil edilen açık hesaplar (tahsilat kaydı olan) kuryede değildir.
      "payments.0": { $exists: false },
      deliveredAt: { $gte: start },
      handedOverAt: { $exists: false },
      ...courierFilter,
    })
      .select({ id: 1, orderNumber: 1, total: 1, payment: 1, deliveredAt: 1, courier: 1, customer: 1, source: 1 })
      .lean(),
    TrendyolOrderModel.find({
      deliveryType: "STORE",
      deliveryTimeSource: "courier",
      paymentKey: { $in: ["cash", "card"] },
      deliveredAt: { $gte: start },
      handedOverAt: { $exists: false },
      ...courierFilter,
    })
      .select({ orderNumber: 1, netTotal: 1, paymentKey: 1, deliveredAt: 1, courier: 1, customerName: 1, neighborhood: 1 })
      .lean(),
    // Yemeksepeti kapıda ödemeleri (nakit / kapıda kart) — kurye ekranından teslim.
    YemeksepetiOrderModel.find({
      paymentType: { $nin: ["ONLINE"] },
      paid: { $ne: true },
      deliveredAt: { $gte: start },
      handedOverAt: { $exists: false },
      ...courierFilter,
    })
      .select({
        orderId: 1,
        shortCode: 1,
        status: 1,
        liveState: 1,
        subtotal: 1,
        discountTotal: 1,
        customerTotal: 1,
        paymentType: 1,
        paymentLabel: 1,
        paid: 1,
        deliveredAt: 1,
        courier: 1,
        customerName: 1,
        "address.area": 1,
      })
      .lean(),
    // Migros kapıda ödemeleri — yalnız bizim kuryemizin götürdükleri (Migros
    // kuryesi parayı kendisi alır).
    MigrosOrderModel.find({
      isOnlinePayment: { $ne: true },
      deliveryProvider: { $ne: "MIGROS" },
      cancelledAt: { $exists: false },
      deliveredAt: { $gte: start },
      handedOverAt: { $exists: false },
      ...courierFilter,
    })
      .select({
        orderId: 1,
        shortCode: 1,
        status: 1,
        migrosStep: 1,
        customerTotal: 1,
        total: 1,
        paymentName: 1,
        paymentLabel: 1,
        deliveredAt: 1,
        courier: 1,
        customerName: 1,
        district: 1,
      })
      .lean(),
    // Açık hesap tahsilatları — kurye kapıda nakit/kart aldı, kasaya henüz gelmedi.
    CollectionTaskModel.find({
      status: "collected",
      "payment.method": { $in: ["cash", "card"] },
      collectedAt: { $gte: start },
      handedOverAt: { $exists: false },
      ...courierFilter,
    })
      .select({ id: 1, collectedAmount: 1, payment: 1, collectedAt: 1, courier: 1, customer: 1 })
      .lean(),
  ]);

  const out: PendingOrder[] = [];
  for (const o of manual) {
    const c = o.customer as { name?: string; address?: string } | undefined;
    // Nakit/kart kuryededir; IBAN ve yemek kartı kasaya gelmez ama yönetici
    // aynı ekranda hesaba geçtiğini kontrol edip onaylar.
    const parts = paymentParts(o.payment as PaymentInfo | undefined, o.total ?? 0);
    const sumOf = (m: string) => parts.filter((p) => p.method === m).reduce((s, p) => s + p.amount, 0);
    const cash = sumOf("cash");
    const card = sumOf("card");
    const checkTransfer = o.source === "manual" && !!o.deliveredAt && o.deliveredAt >= transferStart;
    const iban = checkTransfer ? sumOf("iban") : 0;
    const mealCard = checkTransfer ? sumOf("meal_card") : 0;
    if (cash + card + iban + mealCard <= 0) continue;
    const byAmount = (
      [
        ["card", card],
        ["iban", iban],
        ["meal_card", mealCard],
      ] as const
    ).reduce((best, x) => (x[1] > best[1] ? x : best));
    out.push({
      source: "manual",
      ref: o.id,
      orderNumber: String(o.orderNumber),
      method: cash > 0 ? "cash" : byAmount[0],
      amount: cash + card + iban + mealCard,
      cash,
      card,
      iban,
      mealCard,
      split: parts.length > 1,
      deliveredAt: (o.deliveredAt ?? new Date()).toISOString(),
      customer: c?.address || c?.name || "",
      courier: o.courier?.trim() || UNASSIGNED,
    });
  }
  for (const t of trendyol) {
    out.push({
      source: "trendyol",
      ref: t.orderNumber,
      orderNumber: t.orderNumber,
      method: t.paymentKey === "card" ? "card" : "cash",
      amount: t.netTotal ?? 0,
      cash: t.paymentKey === "card" ? 0 : t.netTotal ?? 0,
      card: t.paymentKey === "card" ? t.netTotal ?? 0 : 0,
      split: false,
      deliveredAt: (t.deliveredAt ?? new Date()).toISOString(),
      customer: [t.customerName, t.neighborhood].filter(Boolean).join(" · "),
      courier: t.courier?.trim() || UNASSIGNED,
    });
  }
  for (const y of ys) {
    const m = ysMoney(y);
    if (m.cancelled || m.method === "online" || m.method === "meal_card" || m.paid <= 0) continue;
    const isCard = m.method === "card";
    out.push({
      source: "yemeksepeti",
      ref: y.orderId,
      orderNumber: y.shortCode || y.orderId.split("-").pop() || y.orderId,
      method: isCard ? "card" : "cash",
      amount: m.paid,
      cash: isCard ? 0 : m.paid,
      card: isCard ? m.paid : 0,
      split: false,
      deliveredAt: (y.deliveredAt ?? new Date()).toISOString(),
      customer: [y.customerName, y.address?.area].filter(Boolean).join(" · "),
      courier: y.courier?.trim() || UNASSIGNED,
    });
  }
  for (const g of mg) {
    if (g.status === "CANCELLED" || g.migrosStep === "Rejected") continue;
    const method = migrosCashMethod(g.paymentName, g.paymentLabel);
    if (!method) continue; // yemek kartı kapıda kodla ödenir, kasaya para gelmez
    const amount = g.customerTotal || g.total || 0;
    if (amount <= 0) continue;
    out.push({
      source: "migros",
      ref: String(g.orderId),
      orderNumber: g.shortCode || String(g.orderId),
      method,
      amount,
      cash: method === "cash" ? amount : 0,
      card: method === "card" ? amount : 0,
      split: false,
      deliveredAt: (g.deliveredAt ?? new Date()).toISOString(),
      customer: [g.customerName, g.district].filter(Boolean).join(" · "),
      courier: g.courier?.trim() || UNASSIGNED,
    });
  }
  for (const t of collections) {
    const amount = t.collectedAmount ?? 0;
    if (amount <= 0) continue;
    const isCard = t.payment?.method === "card";
    out.push({
      source: "collection",
      ref: t.id,
      orderNumber: "Tahsilat",
      method: isCard ? "card" : "cash",
      amount,
      cash: isCard ? 0 : amount,
      card: isCard ? amount : 0,
      split: false,
      deliveredAt: (t.collectedAt ?? new Date()).toISOString(),
      customer: [t.customer?.name, t.customer?.address].filter(Boolean).join(" · "),
      courier: t.courier?.trim() || UNASSIGNED,
    });
  }
  return out;
}

// Migros kapıda ödeme türü (bkz. lib/migros/toOrder mapPayment). Yemek kartı → null.
function migrosCashMethod(name?: string | null, label?: string | null): "cash" | "card" | null {
  const n = (name ?? "").toUpperCase();
  const l = (label ?? "").toLocaleLowerCase("tr");
  if (/TICKET|MEAL/.test(n) || /yemek kart/.test(l)) return null;
  if (/CARD/.test(n) || /kredi|kart/.test(l)) return "card";
  return "cash";
}

export async function getCourierCash(): Promise<CourierCashState> {
  try {
    await connectDB();
    const [orders, alert] = await Promise.all([pendingOrders(), readAlert()]);

    const map = new Map<string, CourierCashRow>();
    for (const o of orders) {
      const { courier, ...order } = o;
      let row = map.get(courier);
      if (!row) {
        row = {
          courier,
          cash: 0,
          card: 0,
          iban: 0,
          mealCard: 0,
          orderCount: 0,
          oldestAt: order.deliveredAt,
          orders: [],
        };
        map.set(courier, row);
      }
      row.cash += order.cash;
      row.card += order.card;
      row.iban += order.iban ?? 0;
      row.mealCard += order.mealCard ?? 0;
      row.orderCount++;
      if (order.deliveredAt < row.oldestAt) row.oldestAt = order.deliveredAt;
      row.orders.push(order);
    }

    const rows = [...map.values()]
      .map((r) => ({
        ...r,
        orders: r.orders.sort((a, b) => a.deliveredAt.localeCompare(b.deliveredAt)),
      }))
      .sort((a, b) => b.cash - a.cash || b.card - a.card);

    return {
      rows,
      alert,
      totalCash: rows.reduce((s, r) => s + r.cash, 0),
      totalCard: rows.reduce((s, r) => s + r.card, 0),
      totalIban: rows.reduce((s, r) => s + r.iban, 0),
      totalMealCard: rows.reduce((s, r) => s + r.mealCard, 0),
    };
  } catch (error) {
    console.error("[getCourierCash]", error);
    return { rows: [], alert: DEFAULT_ALERT, totalCash: 0, totalCard: 0, totalIban: 0, totalMealCard: 0 };
  }
}

// Verilen (hâlâ teslim edilmemiş) siparişleri tek teslim kaydına bağlar.
async function recordHandover(
  courier: string,
  pending: PendingOrder[],
  countedCash?: number | null,
  note?: string,
): Promise<CashHandoverRecord> {
  const expectedCash = pending.reduce((s, o) => s + o.cash, 0);
  const expectedCard = pending.reduce((s, o) => s + o.card, 0);
  const expectedIban = pending.reduce((s, o) => s + (o.iban ?? 0), 0);
  const expectedMealCard = pending.reduce((s, o) => s + (o.mealCard ?? 0), 0);
  const counted =
    countedCash != null && Number.isFinite(countedCash) && countedCash >= 0
      ? Math.round(countedCash * 100) / 100
      : null;
  const now = new Date();
  const id = generateId();

  const manualIds = pending.filter((o) => o.source === "manual").map((o) => o.ref);
  const tyNumbers = pending.filter((o) => o.source === "trendyol").map((o) => o.ref);
  const ysIds = pending.filter((o) => o.source === "yemeksepeti").map((o) => o.ref);
  const mgIds = pending.filter((o) => o.source === "migros").map((o) => Number(o.ref));
  const taskIds = pending.filter((o) => o.source === "collection").map((o) => o.ref);
  const mark = { $set: { handedOverAt: now, handoverId: id } };
  await Promise.all([
    manualIds.length
      ? OrderModel.updateMany({ id: { $in: manualIds }, handedOverAt: { $exists: false } }, mark)
      : null,
    tyNumbers.length
      ? TrendyolOrderModel.updateMany(
          { orderNumber: { $in: tyNumbers }, handedOverAt: { $exists: false } },
          mark,
        )
      : null,
    ysIds.length
      ? YemeksepetiOrderModel.updateMany({ orderId: { $in: ysIds }, handedOverAt: { $exists: false } }, mark)
      : null,
    mgIds.length
      ? MigrosOrderModel.updateMany({ orderId: { $in: mgIds }, handedOverAt: { $exists: false } }, mark)
      : null,
    taskIds.length
      ? CollectionTaskModel.updateMany({ id: { $in: taskIds }, handedOverAt: { $exists: false } }, mark)
      : null,
  ]);

  const doc = {
    id,
    courier: courier || "Kurye belirtilmemiş",
    expectedCash,
    expectedCard,
    expectedIban,
    expectedMealCard,
    orderCount: pending.length,
    countedCash: counted ?? undefined,
    cashDiff: counted == null ? 0 : Math.round((counted - expectedCash) * 100) / 100,
    note: note?.trim() || undefined,
    at: now,
  };
  // Döküm: geçmişte "neyi ne zaman aldım" ve yanlış alınanı geri almak için.
  const items = pending.map((o) => ({
    source: o.source,
    ref: o.ref,
    orderNumber: o.orderNumber,
    customer: o.customer,
    cash: o.cash,
    card: o.card,
    iban: o.iban ?? 0,
    mealCard: o.mealCard ?? 0,
  }));
  await CashHandoverModel.create({ ...doc, items });
  return { ...doc, countedCash: counted, at: now.toISOString() };
}

// "Teslim aldım": kuryenin ekranda görünen siparişlerini kasaya teslim edildi
// olarak işaretler. refs, yöneticinin gördüğü listedir — tam o anda teslim
// edilen yeni bir sipariş yanlışlıkla kapsanmasın diye sunucu yalnız bunları işler.
export async function handOverCourierCash(input: {
  courier: string;
  refs: { source: CourierCashOrder["source"]; ref: string }[];
  countedCash?: number | null;
  note?: string;
}): Promise<{ ok: boolean; error?: string; record?: CashHandoverRecord }> {
  try {
    await connectDB();

    const wanted = new Set(input.refs.map((r) => `${r.source}:${r.ref}`));
    const pending = (await pendingOrders(input.courier)).filter((o) =>
      wanted.has(`${o.source}:${o.ref}`),
    );
    if (pending.length === 0) {
      return { ok: false, error: "Teslim edilecek para kalmamış (başka ekrandan alınmış olabilir)" };
    }

    const record = await recordHandover(input.courier, pending, input.countedCash, input.note);

    revalidatePath("/gun-sonu");
    await notifyOrdersChanged("cash-handover");

    return { ok: true, record };
  } catch (error) {
    console.error("[handOverCourierCash]", error);
    return { ok: false, error: "Teslim kaydedilemedi" };
  }
}

// "Hepsini teslim aldım": ekrandaki tüm siparişler, kurye başına ayrı kayıt.
export async function handOverAllCourierCash(
  refs: { source: CourierCashOrder["source"]; ref: string }[],
): Promise<{ ok: boolean; error?: string; count?: number; cash?: number; card?: number }> {
  try {
    await connectDB();
    const wanted = new Set(refs.map((r) => `${r.source}:${r.ref}`));
    const pending = (await pendingOrders()).filter((o) => wanted.has(`${o.source}:${o.ref}`));
    if (pending.length === 0) {
      return { ok: false, error: "Teslim edilecek para kalmamış (başka ekrandan alınmış olabilir)" };
    }
    const byCourier = new Map<string, PendingOrder[]>();
    for (const o of pending) byCourier.set(o.courier, [...(byCourier.get(o.courier) ?? []), o]);
    const records = [];
    for (const [courier, list] of byCourier) records.push(await recordHandover(courier, list));

    revalidatePath("/gun-sonu");
    await notifyOrdersChanged("cash-handover");
    return {
      ok: true,
      count: pending.length,
      cash: records.reduce((s, r) => s + r.expectedCash, 0),
      card: records.reduce((s, r) => s + r.expectedCard, 0),
    };
  } catch (error) {
    console.error("[handOverAllCourierCash]", error);
    return { ok: false, error: "Teslim kaydedilemedi" };
  }
}

// Teslim geçmişi — en yeniler üstte.
export async function getCashHandovers(limit = 50): Promise<CashHandoverRecord[]> {
  try {
    await connectDB();
    const docs = await CashHandoverModel.find()
      .sort({ at: -1 })
      .limit(Math.min(200, Math.max(1, limit)))
      .lean();
    return docs.map((d) => ({
      id: d.id,
      courier: d.courier,
      expectedCash: d.expectedCash ?? 0,
      expectedCard: d.expectedCard ?? 0,
      expectedIban: d.expectedIban ?? 0,
      expectedMealCard: d.expectedMealCard ?? 0,
      orderCount: d.orderCount ?? 0,
      countedCash: d.countedCash ?? null,
      cashDiff: d.cashDiff ?? 0,
      note: d.note ?? undefined,
      at: new Date(d.at).toISOString(),
    }));
  } catch (error) {
    console.error("[getCashHandovers]", error);
    return [];
  }
}

export async function getCashAlertSettings(): Promise<CashAlertSettings> {
  try {
    await connectDB();
    return await readAlert();
  } catch (error) {
    console.error("[getCashAlertSettings]", error);
    return DEFAULT_ALERT;
  }
}

export async function setCashAlertSettings(
  input: CashAlertSettings,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const amount = Math.round(Number(input.amount));
    const minutes = Math.round(Number(input.minutes));
    if (!Number.isFinite(amount) || amount < 100 || amount > 100_000) {
      return { ok: false, error: "Tutar 100–100.000 TL arasında olmalı" };
    }
    if (!Number.isFinite(minutes) || minutes < 15 || minutes > 1440) {
      return { ok: false, error: "Süre 15–1440 dk arasında olmalı" };
    }
    await connectDB();
    await SettingModel.updateOne(
      { key: ALERT_KEY },
      { $set: { value: { amount, minutes } } },
      { upsert: true },
    );
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    console.error("[setCashAlertSettings]", error);
    return { ok: false, error: "Uyarı ayarı kaydedilemedi" };
  }
}

// Kurye ekranı için: yalnız bu kuryenin üzerindeki para + uyarı eşikleri.
export async function getMyCourierCash(courier: string): Promise<{
  cash: number;
  card: number;
  orderCount: number;
  oldestCashAt: string | null;
  alert: CashAlertSettings;
}> {
  const empty = { cash: 0, card: 0, orderCount: 0, oldestCashAt: null, alert: DEFAULT_ALERT };
  const name = courier.trim();
  if (!name) return empty;
  try {
    await connectDB();
    const [all, alert] = await Promise.all([pendingOrders(name), readAlert()]);
    // Kurye yalnız cebindeki parayı görür; IBAN / yemek kartı kontrolü panelde.
    const orders = all.filter((o) => o.cash + o.card > 0);
    const cashOrders = orders.filter((o) => o.cash > 0);
    return {
      cash: orders.reduce((s, o) => s + o.cash, 0),
      card: orders.reduce((s, o) => s + o.card, 0),
      orderCount: orders.length,
      oldestCashAt: cashOrders.length
        ? cashOrders.reduce((m, o) => (o.deliveredAt < m ? o.deliveredAt : m), cashOrders[0].deliveredAt)
        : null,
      alert,
    };
  } catch (error) {
    console.error("[getMyCourierCash]", error);
    return empty;
  }
}

// ─── Sipariş içeriği (kuryedeki para dökümünden tıklayınca) ─────────────────
// Dört kaynağı tek biçime indirger; ödeme kırılımı zaten satırda olduğu için
// burada yalnız içerik + müşteri + not döner.
export interface CashOrderDetail {
  source: CourierCashOrder["source"];
  orderNumber: string;
  placedAt: string | null; // ISO
  deliveredAt: string | null; // ISO
  courier: string | null;
  customerName: string;
  phone: string | null;
  address: string | null;
  note: string | null;
  lines: { name: string; quantity: number; total: number; options: string[] }[];
  subtotal: number | null; // ürünler toplamı (biliniyorsa)
  discount: number; // müşteriye yapılan indirim
  deliveryFee: number;
  total: number; // müşterinin ödediği
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const sumLines = (l: CashOrderDetail["lines"]) => l.reduce((s, x) => s + x.total, 0);

export async function getCashOrderDetail(
  source: CourierCashOrder["source"],
  ref: string,
): Promise<CashOrderDetail | null> {
  if (typeof ref !== "string" || !ref || ref.length > 64) return null;
  try {
    await connectDB();

    if (source === "manual") {
      const o = await OrderModel.findOne({ id: ref }).lean();
      if (!o) return null;
      const lines = (o.items ?? []).map((it) => {
        const portion = it.portion?.label && it.portion.size !== "full" ? ` (${it.portion.label})` : "";
        const extras = (it.optionExtras ?? []).map((e) => e.label ?? "").filter(Boolean);
        const opts = [...(it.options ?? []), ...extras.filter((e) => !(it.options ?? []).includes(e))];
        if (it.note?.trim()) opts.push(`Not: ${it.note.trim()}`);
        return { name: `${it.product?.name ?? ""}${portion}`, quantity: it.quantity ?? 1, total: it.totalPrice ?? 0, options: opts };
      });
      const c = o.customer;
      return {
        source,
        orderNumber: String(o.orderNumber),
        placedAt: iso(o.createdAt),
        deliveredAt: iso(o.deliveredAt),
        courier: o.courier ?? null,
        customerName: c?.name?.trim() || "Müşteri",
        phone: c?.phone || null,
        address: [c?.address, c?.addressDetail].filter(Boolean).join(" — ") || null,
        note: o.notes?.trim() || null,
        lines,
        subtotal: o.subtotal ?? sumLines(lines),
        discount: o.discount?.amount ?? 0,
        deliveryFee: o.deliveryFee ?? 0,
        total: o.total ?? 0,
      };
    }

    if (source === "trendyol") {
      const t = await TrendyolOrderModel.findOne({ orderNumber: ref }).lean();
      if (!t) return null;
      const lines = (t.lines ?? []).map((l) => {
        const opts = [
          ...(l.modifiers ?? []).map((m) => m.name ?? ""),
          ...(l.extras ?? []).map((m) => m.name ?? ""),
          ...(l.removed ?? []).map((r) => `${r} olmasın`),
        ].filter(Boolean);
        return { name: l.name ?? "", quantity: l.quantity ?? 1, total: (l.unitSellingPrice ?? 0) * (l.quantity ?? 1), options: opts };
      });
      return {
        source,
        orderNumber: t.orderNumber,
        placedAt: iso(t.packageCreationDate),
        deliveredAt: iso(t.deliveredAt),
        courier: t.courier ?? null,
        customerName: t.customerName?.trim() || "Trendyol müşterisi",
        phone: t.phone || null,
        address: t.addressFull || [t.neighborhood, t.street].filter(Boolean).join(", ") || null,
        note: t.customerNote?.trim() || null,
        lines,
        subtotal: t.totalPrice ?? sumLines(lines),
        discount: t.sellerDiscount ?? 0,
        deliveryFee: 0,
        total: t.netTotal ?? 0,
      };
    }

    if (source === "yemeksepeti") {
      const y = await YemeksepetiOrderModel.findOne({ orderId: ref }).lean();
      if (!y) return null;
      const m = ysMoney(y);
      const src = y.lines?.length ? y.lines : (y.liveLines ?? []);
      const lines = src.map((l) => {
        const opts = (l.options ?? []).map((o) => o.name ?? "").filter(Boolean);
        if (l.note?.trim()) opts.push(`Not: ${l.note.trim()}`);
        return { name: l.name ?? "", quantity: l.quantity ?? 1, total: (l.unitPrice ?? 0) * (l.quantity ?? 1), options: opts };
      });
      const a = y.address;
      const street = [a?.street, a?.building ? `No:${a.building}` : "", a?.buildingName].filter(Boolean).join(" ");
      return {
        source,
        orderNumber: y.shortCode || y.orderId.split("-").pop() || y.orderId,
        placedAt: iso(y.placedAt),
        deliveredAt: iso(y.deliveredAt),
        courier: y.courier ?? null,
        customerName: y.customerName?.trim() || "Yemeksepeti müşterisi",
        phone: y.customerPhone ?? null,
        address: [street || a?.info, a?.area].filter(Boolean).join(", ") || null,
        note: (y.comment ?? "").replace(y.paymentLabel ?? "\u0000", "").trim() || null,
        lines,
        subtotal: m.listPrice || sumLines(lines),
        discount: m.discount,
        deliveryFee: 0,
        total: m.paid,
      };
    }

    if (source === "collection") {
      const t = await CollectionTaskModel.findOne({ id: ref }).lean();
      if (!t) return null;
      // İçerik: tahsilatın düştüğü siparişler (her satır = bir açık hesap).
      const orders = await OrderModel.find({ id: { $in: t.orderIds ?? [] } })
        .select({ id: 1, orderNumber: 1, createdAt: 1, payments: 1 })
        .lean();
      const lines = orders.map((o) => {
        const paid = (o.payments ?? [])
          .filter((p) => p.taskId === t.id)
          .reduce((s, p) => s + (p.amount ?? 0), 0);
        const day = o.createdAt
          ? new Date(o.createdAt).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" })
          : "";
        return { name: `Açık hesap #${o.orderNumber}`, quantity: 1, total: paid, options: day ? [day] : [] };
      });
      const c = t.customer;
      const note = (t.events ?? []).find((e) => e.type === "collected")?.note;
      return {
        source,
        orderNumber: "Tahsilat",
        placedAt: iso(t.createdAt),
        deliveredAt: iso(t.collectedAt),
        courier: t.courier ?? null,
        customerName: c?.name?.trim() || "Müşteri",
        phone: c?.phone || null,
        address: [c?.address, c?.addressDetail].filter(Boolean).join(" — ") || null,
        note: note?.trim() || null,
        lines,
        subtotal: t.collectedAmount ?? sumLines(lines),
        discount: 0,
        deliveryFee: 0,
        total: t.collectedAmount ?? 0,
      };
    }

    if (source === "migros") {
      const id = Number(ref);
      if (!Number.isFinite(id)) return null;
      const g = await MigrosOrderModel.findOne({ orderId: id }).lean();
      if (!g) return null;
      const lines = (g.lines ?? []).map((l) => {
        const opts = (l.options ?? [])
          .map((o) => (o.name?.trim() ? (o.excluded ? `${o.name.trim()} olmasın` : o.name.trim()) : ""))
          .filter(Boolean);
        if (l.note?.trim()) opts.push(`Not: ${l.note.trim()}`);
        return { name: l.name ?? "", quantity: l.quantity ?? 1, total: l.total ?? 0, options: opts };
      });
      return {
        source,
        orderNumber: g.shortCode || String(g.orderId),
        placedAt: iso(g.placedAt),
        deliveredAt: iso(g.deliveredAt),
        courier: g.courier ?? null,
        customerName: g.customerName?.trim() || "Migros müşterisi",
        phone: g.customerPhone ?? null,
        address: [g.address, g.district, g.town].filter(Boolean).join(", ") || null,
        note: [g.note, g.addressDirection ? `Adres tarifi: ${g.addressDirection}` : ""].filter(Boolean).join(" · ") || null,
        lines,
        subtotal: g.total ?? sumLines(lines),
        discount: (g.restaurantDiscount ?? 0) + (g.migrosDiscount ?? 0),
        deliveryFee: 0,
        total: g.customerTotal || g.total || 0,
      };
    }
    return null;
  } catch (error) {
    console.error("[getCashOrderDetail]", error);
    return null;
  }
}
