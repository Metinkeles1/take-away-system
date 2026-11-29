"use server";

// Migros Yemek siparişlerinin panel/kurye işlemleri. trendyolCourier.ts ve
// yemeksepetiCourier.ts ile AYNI imzalar (ref = Migros sipariş no) → kurye
// ekranı ve panel kaynağa göre doğru fonksiyonu seçer.
//
// Fark: Migros'a geri yazılır. Kabul/red hemen gönderilir (sonuç ekranda),
// "Yola çıktım" ve "Teslim" önce bizim kayda işlenir, Migros'a arkadan iletilir
// (kurye beklemesin). İletilemezse kartta "Migros'a iletilemedi" görünür.

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { connectDB } from "@/lib/mongodb";
import MigrosOrderModel from "@/models/MigrosOrder";
import SettingModel from "@/models/Setting";
import { notifyOrdersChanged } from "@/lib/pusher/server";
import { istanbulDayStart } from "@/lib/datetime";
import {
  cancelMigrosOrder,
  getMigrosCancelReasons as fetchCancelReasons,
  getMigrosStoreDetail,
  updateMigrosOrderStatus,
  type MigrosCancelReason,
} from "@/lib/migros/client";
import { migrosConfig, migrosWebhookCreds } from "@/lib/migros/config";
import { advanceMigrosOrder, isMigrosAutoAccept, MIGROS_AUTO_ACCEPT_KEY } from "@/lib/migros/orders";
import { isMigrosDelivery, mgDocToOrder, MG_ORDER_FIELDS, type MgOrderDoc } from "@/lib/migros/toOrder";
import type { Order } from "@/types";

type Result = { ok: boolean; error?: string; takenBy?: string };

// Kimse "Teslim"e basmasa bile ertesi güne sarkmasın.
const ACTIVE_WINDOW_MS = 6 * 60 * 60 * 1000;
// Migros onaylanmayan siparişi 10 dk'da iptal ediyor; iptal webhook'u kaçarsa
// diye 15 dk'dan eski onaysız siparişi listede tutma.
const PENDING_STALE_MS = 15 * 60 * 1000;
// Migros: sipariş oluştuktan 30 sn sonra reddedilebilir/iptal edilebilir.
const REJECT_AFTER_MS = 30_000;

const notify = (reason: string) => after(() => notifyOrdersChanged(reason));
const toId = (ref: string) => Number(ref);

// Aktif Migros siparişleri. forCourier: Migros kuryesinin götürdüklerini çıkar
// (bizim kuryelerin ekranında görünmesin; panelde görünür).
export async function getActiveMigrosOrders(forCourier = false): Promise<Order[]> {
  try {
    await connectDB();
    const now = Date.now();
    const docs = await MigrosOrderModel.find({
      deliveredAt: { $exists: false },
      cancelledAt: { $exists: false },
      placedAt: { $gte: new Date(now - ACTIVE_WINDOW_MS) },
      ...(forCourier ? { deliveryProvider: { $ne: "MIGROS" } } : {}),
    })
      .select(MG_ORDER_FIELDS)
      .sort({ placedAt: 1 })
      .lean<MgOrderDoc[]>();
    return docs
      .map(mgDocToOrder)
      .filter((o) => o.status !== "cancelled" && o.status !== "delivered")
      .filter((o) => o.status !== "pending" || now - new Date(o.createdAt).getTime() < PENDING_STALE_MS);
  } catch (err) {
    console.warn("[migros active read]", err);
    return [];
  }
}

// Sipariş geçmişi (/orders) — salt okunur liste.
export async function getMigrosOrdersForList(
  period: "today" | "week" | "month" | "all" = "week",
): Promise<Order[]> {
  try {
    await connectDB();
    const cutoff =
      period === "all"
        ? null
        : period === "today"
          ? istanbulDayStart()
          : new Date(Date.now() - (period === "week" ? 7 : 30) * 24 * 60 * 60 * 1000);
    const docs = await MigrosOrderModel.find(cutoff ? { placedAt: { $gte: cutoff } } : {})
      .select(MG_ORDER_FIELDS)
      .sort({ placedAt: -1 })
      .limit(2000)
      .lean<MgOrderDoc[]>();
    return docs.map((d) => ({ ...mgDocToOrder(d), id: `mgarch-${d.orderId}` }));
  } catch (err) {
    console.warn("[migros list]", err);
    return [];
  }
}

// ─── Kabul / Red ────────────────────────────────────────────────────────────

export async function acceptMigrosOrder(ref: string): Promise<Result> {
  try {
    const res = await advanceMigrosOrder(toId(ref), "Approved", "panel");
    notify("migros-accepted");
    return res.ok ? { ok: true } : { ok: false, error: res.error ?? "Kabul edilemedi" };
  } catch (err) {
    console.error("[acceptMigrosOrder]", err);
    return { ok: false, error: "Kabul edilemedi" };
  }
}

export async function getMigrosCancelReasons(): Promise<{ ok: boolean; reasons?: MigrosCancelReason[]; error?: string }> {
  const res = await fetchCancelReasons();
  return res.ok ? { ok: true, reasons: res.data ?? [] } : { ok: false, error: res.error };
}

// Onaylanmamış sipariş → "Rejected"; onaylanmış (henüz hazırlanmamış) → CancelOrder.
export async function rejectMigrosOrder(ref: string, cancelReasonId: number): Promise<Result> {
  try {
    await connectDB();
    const orderId = toId(ref);
    const doc = await MigrosOrderModel.findOne({ orderId })
      .select({ storeId: 1, userId: 1, migrosStep: 1, placedAt: 1, createdAt: 1, cancelledAt: 1 })
      .lean();
    if (!doc) return { ok: false, error: "Sipariş bulunamadı" };
    if (doc.cancelledAt) return { ok: true };
    const since = Date.now() - new Date(doc.createdAt ?? doc.placedAt ?? 0).getTime();
    if (since < REJECT_AFTER_MS) {
      return { ok: false, error: `Migros ilk 30 sn red kabul etmiyor — ${Math.ceil((REJECT_AFTER_MS - since) / 1000)} sn sonra tekrar dene` };
    }
    if (doc.migrosStep && doc.migrosStep !== "Approved") {
      return { ok: false, error: "Hazırlanan sipariş iptal edilemez" };
    }
    const res = doc.migrosStep
      ? await cancelMigrosOrder({ orderId, storeId: doc.storeId, userId: doc.userId ?? 0, cancelReasonId })
      : await updateMigrosOrderStatus({ orderId, storeId: doc.storeId, status: "Rejected", cancelReasonId });
    if (!res.ok) return { ok: false, error: res.error };
    await MigrosOrderModel.updateOne(
      { orderId },
      { $set: { migrosStep: "Rejected", cancelledAt: new Date(), cancelledBy: "restaurant", status: "CANCELLED" } },
    );
    notify("migros-rejected");
    return { ok: true };
  } catch (err) {
    console.error("[rejectMigrosOrder]", err);
    return { ok: false, error: "Reddedilemedi" };
  }
}

// ─── Kurye işlemleri (Trendyol/Yemeksepeti ile aynı imza) ───────────────────

const freeFilter = { $or: [{ courier: { $exists: false } }, { courier: null }, { courier: "" }] };
const MIGROS_COURIER_MSG = "Bu siparişi Migros kuryesi götürüyor";

async function migrosCourierCheck(orderId: number): Promise<string | null> {
  const doc = await MigrosOrderModel.findOne({ orderId }).select({ deliveryProvider: 1 }).lean();
  if (!doc) return "Paket bulunamadı";
  return isMigrosDelivery(doc) ? MIGROS_COURIER_MSG : null;
}

export async function claimMigrosOrder(ref: string, courier: string): Promise<Result> {
  try {
    const name = courier.trim();
    if (!name) return { ok: false, error: "Kurye adı gerekli" };
    await connectDB();
    const orderId = toId(ref);
    const blocked = await migrosCourierCheck(orderId);
    if (blocked) return { ok: false, error: blocked };
    const doc = await MigrosOrderModel.findOneAndUpdate(
      { orderId, $or: [...freeFilter.$or, { courier: name }] },
      { $set: { courier: name } },
    ).lean();
    if (!doc) {
      const cur = await MigrosOrderModel.findOne({ orderId }).select({ courier: 1 }).lean();
      const takenBy = cur?.courier ?? undefined;
      return { ok: false, error: takenBy ? `${takenBy} bu paketi aldı` : "Paket bulunamadı", takenBy };
    }
    notify("migros-claimed");
    return { ok: true };
  } catch (err) {
    console.error("[claimMigrosOrder]", err);
    return { ok: false, error: "Paket alınamadı" };
  }
}

export async function takeOverMigrosOrder(ref: string, courier: string, from: string): Promise<Result> {
  try {
    const name = courier.trim();
    if (!name) return { ok: false, error: "Kurye adı gerekli" };
    await connectDB();
    const orderId = toId(ref);
    const blocked = await migrosCourierCheck(orderId);
    if (blocked) return { ok: false, error: blocked };
    const doc = await MigrosOrderModel.findOneAndUpdate({ orderId, courier: from }, { $set: { courier: name } }).lean();
    if (!doc) {
      const cur = await MigrosOrderModel.findOne({ orderId }).select({ courier: 1 }).lean();
      if (!cur) return { ok: false, error: "Paket bulunamadı" };
      return { ok: false, error: "Paket el değiştirdi", takenBy: cur.courier ?? undefined };
    }
    notify("migros-taken-over");
    return { ok: true };
  } catch (err) {
    console.error("[takeOverMigrosOrder]", err);
    return { ok: false, error: "Paket devralınamadı" };
  }
}

export async function unclaimMigrosOrder(ref: string, courier: string): Promise<Result> {
  try {
    await connectDB();
    const doc = await MigrosOrderModel.findOneAndUpdate(
      { orderId: toId(ref), courier: courier.trim() },
      { $unset: { courier: "" } },
    );
    if (!doc) return { ok: false, error: "Bu paketi sen almamışsın" };
    notify("migros-unclaimed");
    return { ok: true };
  } catch (err) {
    console.error("[unclaimMigrosOrder]", err);
    return { ok: false, error: "Paket bırakılamadı" };
  }
}

export async function claimManyMigrosOrders(
  refs: string[],
  courier: string,
): Promise<{ ok: boolean; error?: string; claimed?: number }> {
  try {
    const name = courier.trim();
    if (!name || refs.length === 0) return { ok: true, claimed: 0 };
    await connectDB();
    const res = await MigrosOrderModel.updateMany(
      { orderId: { $in: refs.map(toId) }, deliveryProvider: { $ne: "MIGROS" }, ...freeFilter },
      { $set: { courier: name } },
    );
    if (res.modifiedCount > 0) notify("migros-claimed-bulk");
    return { ok: true, claimed: res.modifiedCount };
  } catch (err) {
    console.error("[claimManyMigrosOrders]", err);
    return { ok: false, error: "Paketler alınamadı" };
  }
}

// Migros'a arka planda ilet; sonuç (hata) kayda yazılır, panel tazelenir.
function pushToMigros(orderId: number, target: "Delivery" | "Completed") {
  after(async () => {
    const res = await advanceMigrosOrder(orderId, target).catch((e) => ({ ok: false, error: String(e) }));
    if (!res.ok) {
      console.warn(`[migros ${target}]`, orderId, res.error);
      await notifyOrdersChanged("migros-sync-failed").catch(() => {});
    }
  });
}

// "Yola çıktım" — kayda işlenir, Migros'a Hazırlandı + Yola çıktı gönderilir.
export async function shipMigrosOrder(ref: string, courier?: string): Promise<Result> {
  try {
    await connectDB();
    const orderId = toId(ref);
    const blocked = await migrosCourierCheck(orderId);
    if (blocked) return { ok: false, error: blocked };
    const name = courier?.trim();
    await MigrosOrderModel.updateOne(
      { orderId },
      { $set: { shippedAt: new Date(), ...(name ? { courier: name } : {}) } },
    );
    pushToMigros(orderId, "Delivery");
    notify("migros-shipped");
    return { ok: true };
  } catch (err) {
    console.error("[shipMigrosOrder]", err);
    return { ok: false, error: "Yola çıkış kaydedilemedi" };
  }
}

// "Teslim" — teslim eden kurye + süre kaydedilir, Migros'a "Teslim edildi" gider.
export async function deliverMigrosOrder(ref: string, courier?: string): Promise<Result> {
  try {
    await connectDB();
    const orderId = toId(ref);
    const doc = await MigrosOrderModel.findOne({ orderId })
      .select({ placedAt: 1, courier: 1, shippedAt: 1, deliveryProvider: 1 })
      .lean();
    if (!doc) return { ok: false, error: "Sipariş bulunamadı" };
    if (isMigrosDelivery(doc)) return { ok: false, error: MIGROS_COURIER_MSG };
    const now = new Date();
    const name = courier?.trim() || doc.courier?.trim() || undefined;
    const duration = doc.placedAt
      ? Math.round(((now.getTime() - new Date(doc.placedAt).getTime()) / 60000) * 10) / 10
      : undefined;
    await MigrosOrderModel.updateOne(
      { orderId },
      {
        $set: {
          deliveredAt: now,
          ...(doc.shippedAt ? {} : { shippedAt: now }),
          ...(name ? { courier: name, deliveredBy: name } : {}),
          ...(duration != null && duration >= 0 ? { deliveryDurationMin: duration } : {}),
        },
      },
    );
    pushToMigros(orderId, "Completed");
    notify("migros-delivered");
    return { ok: true };
  } catch (err) {
    console.error("[deliverMigrosOrder]", err);
    return { ok: false, error: "Teslim kaydedilemedi" };
  }
}

// Migros kuryesi götürecekse: "Hazırlandı" bildirimi (kurye gelsin).
export async function markMigrosPrepared(ref: string): Promise<Result> {
  try {
    const res = await advanceMigrosOrder(toId(ref), "Prepared");
    notify("migros-prepared");
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  } catch (err) {
    console.error("[markMigrosPrepared]", err);
    return { ok: false, error: "İletilemedi" };
  }
}

// ─── Ayarlar ────────────────────────────────────────────────────────────────

export interface MigrosStatus {
  apiReady: boolean; // secret key + api key tanımlı
  webhookReady: boolean; // basic auth kullanıcı/şifre tanımlı
  baseUrl: string | null;
  autoAccept: boolean;
}

export async function getMigrosStatus(): Promise<MigrosStatus> {
  const cfg = migrosConfig();
  return {
    apiReady: !!cfg,
    webhookReady: !!migrosWebhookCreds(),
    baseUrl: cfg?.baseUrl ?? null,
    autoAccept: await isMigrosAutoAccept(),
  };
}

export async function setMigrosAutoAccept(on: boolean): Promise<{ ok: boolean; error?: string }> {
  try {
    await connectDB();
    await SettingModel.updateOne({ key: MIGROS_AUTO_ACCEPT_KEY }, { $set: { value: on } }, { upsert: true });
    revalidatePath("/settings");
    return { ok: true };
  } catch (err) {
    console.error("[setMigrosAutoAccept]", err);
    return { ok: false, error: "Ayar kaydedilemedi" };
  }
}

export async function testMigrosConnection(): Promise<{ ok: boolean; error?: string; storeName?: string }> {
  const res = await getMigrosStoreDetail();
  if (!res.ok) return { ok: false, error: res.error };
  const d = res.data ?? {};
  const storeName = String(d.name ?? d.storeName ?? "").trim() || undefined;
  return { ok: true, storeName };
}
