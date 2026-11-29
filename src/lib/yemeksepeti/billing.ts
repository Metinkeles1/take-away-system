import { connectDB } from "@/lib/mongodb";
import SettingModel from "@/models/Setting";
import YemeksepetiOrderModel from "@/models/YemeksepetiOrder";

// Hakediş (kesinti / net) otomatik çekme — eklenti v0.8.
//
// Yemeksepeti siparişin hesabını teslimden birkaç saat sonra kesinleştirir
// (billableStatus UNKNOWN → BILLABLE). Kesinti kalemleri yalnız "sipariş detayı"
// sorgusunda gelir. Eklenti panelin kendi geçmiş/detay sorgusunu bir kez görüp
// öğrenir; sonra ~10 dk'da bir buraya "hangi siparişlerin hesabı eksik" diye
// sorar ve o siparişlerin detayını panelin oturumuyla kendisi çeker. Yanıtlar
// normal ingest yolundan (ingest.ts) kaydedilir.

const REPORT_KEY = "ysBillingSync"; // son eklenti raporu (Ayarlar'da gösterilir)
const LOOKBACK_MS = 5 * 24 * 60 * 60 * 1000; // 5 günden eski sipariş artık sorulmaz
const MIN_AGE_MS = 30 * 60 * 1000; // teslimden hemen sonra sormanın anlamı yok
const RECHECK_MS = 25 * 60 * 1000; // aynı siparişi en sık 25 dk'da bir sor
const BATCH = 8;

// Hesabı eksik siparişleri kiralar (iki sekme aynı anda aynısını çekmesin).
export type BillingJob = { orderId: string; placedAt: string | null };

export async function claimBillingJobs(): Promise<BillingJob[]> {
  await connectDB();
  const now = Date.now();
  const docs = await YemeksepetiOrderModel.find({
    placedAt: { $gte: new Date(now - LOOKBACK_MS), $lte: new Date(now - MIN_AGE_MS) },
    status: { $not: /CANCEL|REJECT|EXPIRED/i },
    liveState: { $not: /CANCEL|REJECT|EXPIRED/i },
    // Net gelmemiş ya da kesinti kalemleri (KDV) henüz okunmamış.
    $and: [
      { $or: [{ netRevenue: null }, { taxTotal: null }] },
      { $or: [{ billingCheckedAt: null }, { billingCheckedAt: { $lt: new Date(now - RECHECK_MS) } }] },
    ],
  })
    .select({ orderId: 1, placedAt: 1 })
    .sort({ placedAt: -1 })
    .limit(BATCH)
    .lean<{ orderId: string; placedAt?: Date }[]>();
  const ids = docs.map((d) => d.orderId);
  if (ids.length) {
    await YemeksepetiOrderModel.updateMany({ orderId: { $in: ids } }, { $set: { billingCheckedAt: new Date() } });
  }
  return docs.map((d) => ({ orderId: d.orderId, placedAt: d.placedAt ? new Date(d.placedAt).toISOString() : null }));
}

export type BillingReport = {
  at: string;
  extVersion?: string;
  learned?: { list: boolean; detail: boolean };
  list?: { status?: number; error?: string };
  details?: { ok: number; failed: number; error?: string };
  detailShape?: string; // detay sorgusunun yapısı (değişken adları + türler, değer yok)
};

export async function recordBillingReport(input: Record<string, unknown>): Promise<void> {
  const short = (v: unknown) => (typeof v === "string" ? v.slice(0, 300) : undefined);
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);
  const learned = obj(input.learned);
  const list = obj(input.list);
  const details = obj(input.details);
  const report: BillingReport = {
    at: new Date().toISOString(),
    extVersion: short(input.extVersion),
    learned: learned ? { list: !!learned.list, detail: !!learned.detail } : undefined,
    list: list ? { status: n(list.status), error: short(list.error) } : undefined,
    details: details ? { ok: n(details.ok) ?? 0, failed: n(details.failed) ?? 0, error: short(details.error) } : undefined,
    detailShape: typeof input.detailShape === "string" ? input.detailShape.slice(0, 1500) : undefined,
  };
  await connectDB();
  await SettingModel.updateOne({ key: REPORT_KEY }, { $set: { value: report } }, { upsert: true });
}

export async function readBillingReport(): Promise<BillingReport | null> {
  await connectDB();
  const doc = await SettingModel.findOne({ key: REPORT_KEY }).lean<{ value?: BillingReport }>();
  return doc?.value ?? null;
}
