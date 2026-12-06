"use server";

import { revalidatePath } from "next/cache";
import { connectDB } from "@/lib/mongodb";
import OrderModel from "@/models/Order";
import TrendyolOrderModel from "@/models/TrendyolOrder";
import YemeksepetiOrderModel from "@/models/YemeksepetiOrder";
import MigrosOrderModel from "@/models/MigrosOrder";
import CollectionTaskModel from "@/models/CollectionTask";
import CashHandoverModel from "@/models/CashHandover";
import { ysMoney } from "@/lib/yemeksepeti/money";
import { paymentParts } from "@/lib/orders/paymentSplit";
import { notifyOrdersChanged } from "@/lib/pusher/server";
import type { PaymentInfo } from "@/types";
import type { CourierCashOrder } from "@/actions/courierCash";

// ─── Teslim geçmişi + geri alma ─────────────────────────────────────────────
// Her "Aldım / Teslim aldım" bir CashHandover kaydıdır. Burada kayıtların
// sipariş sipariş dökümü okunur ve yanlışlıkla alınan sipariş geri alınır:
// sipariş tekrar kuryenin üzerine düşer, kayıttaki tutarlar düşülür, ama kalem
// silinmez — "geri alındı" damgasıyla geçmişte görünmeye devam eder.

type Source = CourierCashOrder["source"];

export interface HandoverItem {
  source: Source;
  ref: string;
  orderNumber: string;
  customer: string;
  cash: number;
  card: number;
  iban: number;
  mealCard: number;
  undoneAt?: string; // ISO
}

export interface HandoverLogEntry {
  id: string;
  courier: string;
  at: string; // ISO
  expectedCash: number;
  expectedCard: number;
  expectedIban: number;
  expectedMealCard: number;
  orderCount: number;
  countedCash: number | null;
  cashDiff: number;
  note?: string;
  undoneAt?: string;
  items: HandoverItem[] | null; // null = eski kayıt, döküm açılınca yüklenir
}

type ItemDoc = Omit<HandoverItem, "undoneAt"> & { undoneAt?: Date };

const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : undefined);
const round2 = (n: number) => Math.round(n * 100) / 100;

function toItem(i: ItemDoc): HandoverItem {
  return {
    source: i.source,
    ref: i.ref,
    orderNumber: i.orderNumber ?? "",
    customer: i.customer ?? "",
    cash: i.cash ?? 0,
    card: i.card ?? 0,
    iban: i.iban ?? 0,
    mealCard: i.mealCard ?? 0,
    undoneAt: iso(i.undoneAt),
  };
}

// Döküm yazılmadan önceki kayıtlar: siparişleri handoverId'den bulup bugünkü
// hâliyle tutarları yeniden hesaplar.
async function legacyItems(handoverId: string): Promise<ItemDoc[]> {
  const [manual, ty, ys, mg, tasks] = await Promise.all([
    OrderModel.find({ handoverId }).select({ id: 1, orderNumber: 1, total: 1, payment: 1, customer: 1 }).lean(),
    TrendyolOrderModel.find({ handoverId })
      .select({ orderNumber: 1, netTotal: 1, paymentKey: 1, customerName: 1, neighborhood: 1 })
      .lean(),
    YemeksepetiOrderModel.find({ handoverId })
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
        customerName: 1,
      })
      .lean(),
    MigrosOrderModel.find({ handoverId })
      .select({ orderId: 1, shortCode: 1, customerTotal: 1, total: 1, paymentName: 1, customerName: 1 })
      .lean(),
    CollectionTaskModel.find({ handoverId })
      .select({ id: 1, collectedAmount: 1, payment: 1, customer: 1 })
      .lean(),
  ]);

  const out: ItemDoc[] = [];
  for (const o of manual) {
    const parts = paymentParts(o.payment as PaymentInfo | undefined, o.total ?? 0);
    const sum = (m: string) => parts.filter((p) => p.method === m).reduce((s, p) => s + p.amount, 0);
    const c = o.customer as { name?: string; address?: string } | undefined;
    out.push({
      source: "manual",
      ref: o.id,
      orderNumber: String(o.orderNumber),
      customer: c?.address || c?.name || "",
      cash: sum("cash"),
      card: sum("card"),
      iban: sum("iban"),
      mealCard: sum("meal_card"),
    });
  }
  for (const t of ty) {
    const isCard = t.paymentKey === "card";
    out.push({
      source: "trendyol",
      ref: t.orderNumber,
      orderNumber: t.orderNumber,
      customer: [t.customerName, t.neighborhood].filter(Boolean).join(" · "),
      cash: isCard ? 0 : (t.netTotal ?? 0),
      card: isCard ? (t.netTotal ?? 0) : 0,
      iban: 0,
      mealCard: 0,
    });
  }
  for (const y of ys) {
    const m = ysMoney(y);
    const isCard = m.method === "card";
    out.push({
      source: "yemeksepeti",
      ref: y.orderId,
      orderNumber: y.shortCode || y.orderId.split("-").pop() || y.orderId,
      customer: y.customerName ?? "",
      cash: isCard ? 0 : m.paid,
      card: isCard ? m.paid : 0,
      iban: 0,
      mealCard: 0,
    });
  }
  for (const g of mg) {
    const amount = g.customerTotal || g.total || 0;
    const isCard = /CARD/i.test(g.paymentName ?? "");
    out.push({
      source: "migros",
      ref: String(g.orderId),
      orderNumber: g.shortCode || String(g.orderId),
      customer: g.customerName ?? "",
      cash: isCard ? 0 : amount,
      card: isCard ? amount : 0,
      iban: 0,
      mealCard: 0,
    });
  }
  for (const t of tasks) {
    const amount = t.collectedAmount ?? 0;
    const isCard = t.payment?.method === "card";
    out.push({
      source: "collection",
      ref: t.id,
      orderNumber: "Tahsilat",
      customer: t.customer?.name ?? "",
      cash: isCard ? 0 : amount,
      card: isCard ? amount : 0,
      iban: 0,
      mealCard: 0,
    });
  }
  return out;
}

type HandoverDoc = {
  id: string;
  courier: string;
  at: Date;
  expectedCash?: number;
  expectedCard?: number;
  expectedIban?: number;
  expectedMealCard?: number;
  orderCount?: number;
  countedCash?: number | null;
  cashDiff?: number;
  note?: string | null;
  undoneAt?: Date | null;
  items?: ItemDoc[] | null;
};

function toEntry(d: HandoverDoc, items: ItemDoc[] | null): HandoverLogEntry {
  return {
    id: d.id,
    courier: d.courier,
    at: new Date(d.at).toISOString(),
    expectedCash: d.expectedCash ?? 0,
    expectedCard: d.expectedCard ?? 0,
    expectedIban: d.expectedIban ?? 0,
    expectedMealCard: d.expectedMealCard ?? 0,
    orderCount: d.orderCount ?? 0,
    countedCash: d.countedCash ?? null,
    cashDiff: d.cashDiff ?? 0,
    note: d.note ?? undefined,
    undoneAt: iso(d.undoneAt),
    items: items ? items.map(toItem) : null,
  };
}

// Son teslimler — en yeni üstte. courier verilirse yalnız o kurye.
export async function getHandoverLog(opts?: { courier?: string; limit?: number }): Promise<HandoverLogEntry[]> {
  try {
    await connectDB();
    const limit = Math.min(200, Math.max(1, opts?.limit ?? 100));
    const filter =
      opts?.courier === undefined
        ? {}
        : { courier: opts.courier || "Kurye belirtilmemiş" };
    const docs = (await CashHandoverModel.find(filter).sort({ at: -1 }).limit(limit).lean()) as unknown as HandoverDoc[];
    return docs.map((d) => toEntry(d, d.items?.length ? d.items : null));
  } catch (error) {
    console.error("[getHandoverLog]", error);
    return [];
  }
}

// Eski (dökümsüz) bir kaydın siparişleri.
export async function getHandoverItems(id: string): Promise<HandoverItem[]> {
  if (typeof id !== "string" || !id || id.length > 64) return [];
  try {
    await connectDB();
    const doc = (await CashHandoverModel.findOne({ id }).lean()) as unknown as HandoverDoc | null;
    if (!doc) return [];
    const items = doc.items?.length ? doc.items : await legacyItems(id);
    return items.map(toItem);
  } catch (error) {
    console.error("[getHandoverItems]", error);
    return [];
  }
}

// Yanlışlıkla alınan siparişi geri al. refs boşsa kaydın tamamı geri alınır.
export async function undoHandover(
  id: string,
  refs?: { source: Source; ref: string }[],
): Promise<{ ok: boolean; error?: string; count?: number }> {
  try {
    await connectDB();
    const doc = (await CashHandoverModel.findOne({ id }).lean()) as unknown as HandoverDoc | null;
    if (!doc) return { ok: false, error: "Teslim kaydı bulunamadı" };

    const items: ItemDoc[] = doc.items?.length ? doc.items.map((i) => ({ ...i })) : await legacyItems(id);
    const wanted = refs?.length ? new Set(refs.map((r) => `${r.source}:${r.ref}`)) : null;
    const targets = items.filter((i) => !i.undoneAt && (!wanted || wanted.has(`${i.source}:${i.ref}`)));
    if (targets.length === 0) return { ok: false, error: "Geri alınacak sipariş yok (zaten geri alınmış olabilir)" };

    // Sipariş tekrar kuryenin üzerine: yalnız BU kayda bağlıysa çöz (sonradan
    // başka teslime girmiş olabilir).
    const unset = { $unset: { handedOverAt: 1, handoverId: 1 } };
    const of = (s: Source) => targets.filter((t) => t.source === s).map((t) => t.ref);
    await Promise.all([
      of("manual").length ? OrderModel.updateMany({ id: { $in: of("manual") }, handoverId: id }, unset) : null,
      of("trendyol").length
        ? TrendyolOrderModel.updateMany({ orderNumber: { $in: of("trendyol") }, handoverId: id }, unset)
        : null,
      of("yemeksepeti").length
        ? YemeksepetiOrderModel.updateMany({ orderId: { $in: of("yemeksepeti") }, handoverId: id }, unset)
        : null,
      of("migros").length
        ? MigrosOrderModel.updateMany({ orderId: { $in: of("migros").map(Number) }, handoverId: id }, unset)
        : null,
      of("collection").length
        ? CollectionTaskModel.updateMany({ id: { $in: of("collection") }, handoverId: id }, unset)
        : null,
    ]);

    const now = new Date();
    const keys = new Set(targets.map((t) => `${t.source}:${t.ref}`));
    for (const i of items) if (keys.has(`${i.source}:${i.ref}`)) i.undoneAt = now;
    const active = items.filter((i) => !i.undoneAt);
    const sum = (k: "cash" | "card" | "iban" | "mealCard") => round2(active.reduce((s, i) => s + (i[k] ?? 0), 0));
    const expectedCash = sum("cash");
    const counted = doc.countedCash;

    await CashHandoverModel.updateOne(
      { id },
      {
        $set: {
          items,
          expectedCash,
          expectedCard: sum("card"),
          expectedIban: sum("iban"),
          expectedMealCard: sum("mealCard"),
          orderCount: active.length,
          cashDiff: counted == null ? 0 : round2(counted - expectedCash),
          ...(active.length === 0 ? { undoneAt: now } : {}),
        },
      },
    );

    revalidatePath("/gun-sonu");
    await notifyOrdersChanged("cash-handover");
    return { ok: true, count: targets.length };
  } catch (error) {
    console.error("[undoHandover]", error);
    return { ok: false, error: "Geri alınamadı" };
  }
}
