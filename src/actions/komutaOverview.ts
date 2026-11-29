"use server";

// Komuta Merkezi veri katmanı — kanal filtresini gerçek anlamda birleştirir.
// Manuel/Getir/Yemeksepeti DB'den (getDashboardOverview); Trendyol ise canlı
// API'den (getTrendyolDashboardStats) gelir ve aynı DashboardOverview şekline
// map edilir. "Hepsi" = manuel(DB) + Trendyol(API) birleşimi.
//
// Üretilenler:
//  - split*  : ürün/ödeme/trend için Kendi vs Trendyol kırılımı (iki renkli çubuk)
//  - mealCardBrands : yemek kartı markası bazında tutar (Kendi DB + Trendyol API)
//  - trendyolOps    : Trendyol sipariş/teslim/iptal sayıları (operasyon kartları)
//
// Sınır: Trendyol API'si hafta/ay için GÜNLÜK trend vermez (yalnız saatlik) ve
// önceki dönem kıyası sağlamaz → Trendyol dahil görünümlerde delta gizlenir.

import { connectDB } from "@/lib/mongodb";
import OrderModel from "@/models/Order";
import {
  getDashboardOverview,
  getPeriodOrders,
  ysOverviewRows,
  type YsOverviewRow,
  type DashboardOverview,
  type PaymentKey,
} from "./dashboardOverview";
import {
  getTrendyolDashboardStats,
  getTrendyolPeriodOrders,
  type TrendyolDashboardStats,
  type TrendyolPeriodOrder,
} from "./trendyolDashboard";
import { type OrderSource, type PaymentInfo } from "@/types";
import {
  isSplitPayment,
  paymentMethodFilter,
  paymentParts,
} from "@/lib/orders/paymentSplit";
import { periodWindows, type DashboardPeriod } from "@/lib/dashboardPeriods";
import TrendyolOrderModel from "@/models/TrendyolOrder";
import { ensureTrendyolArchiveFresh, LIVE_MAX_AGE_MS } from "@/lib/trendyol/archive";
import { runWithTrendyolScope } from "@/lib/integrations/trendyol/scope";
import { trendyolAccountLabeler } from "@/lib/integrations/trendyol/accounts";
import { archivedNet, archivedPaymentLabel } from "@/lib/integrations/trendyol/packageUtils";

type Channel = OrderSource | "all";
type OverviewMetric = DashboardOverview["current"];

export interface ChannelQty {
  quantity: number;
  revenue: number;
}
export interface SplitTrendPoint {
  label: string;
  own: number;
  trendyol: number;
  yemeksepeti: number;
}
export interface SplitProduct {
  name: string;
  quantity: number;
  revenue: number;
  own: ChannelQty;
  trendyol: ChannelQty;
  yemeksepeti: ChannelQty;
}
export interface SplitPayment {
  key: PaymentKey;
  label: string;
  amount: number;
  own: number;
  trendyol: number;
  yemeksepeti: number;
}
export interface MealCardBrandRow {
  brand: string;
  label: string;
  own: number;
  trendyol: number;
  yemeksepeti: number;
  amount: number;
}
export interface TrendyolOps {
  available: boolean;
  orderCount: number;
  delivered: number;
  cancelled: number;
}

export interface ChannelTotals {
  revenue: number;
  orderCount: number;
  net: number;
}
export interface KomutaBreakdown {
  own: ChannelTotals; // kendi kanallar (telefon/paket, Getir…) — Trendyol ve Yemeksepeti hariç
  trendyol: ChannelTotals;
  yemeksepeti: ChannelTotals;
}

export interface KomutaOverview extends DashboardOverview {
  splitTrend: SplitTrendPoint[];
  splitProducts: SplitProduct[];
  splitPayments: SplitPayment[];
  mealCardBrands: MealCardBrandRow[];
  trendyolOps: TrendyolOps;
  breakdown: KomutaBreakdown; // KPI kartlarındaki Kendi/Trendyol çipleri için
}

type KomutaOverviewBase = Omit<KomutaOverview, "mealCardBrands" | "trendyolOps">;

// Birleşik sipariş satırı (KPI → siparişleri gör).
export interface KomutaOrderRow {
  id: string | null; // DB id (linklenir); Trendyol'da null; Yemeksepeti'de orderId (detay paneli)
  orderNumber: string;
  channel: "own" | "trendyol" | "yemeksepeti";
  customerName: string;
  time: string; // HH:MM
  dateLabel: string; // "12 Eyl" — çok günlü dönemlerde gösterilir
  createdAt: number; // ms — sıralama
  total: number;
  net: number;
  netEstimated?: boolean; // Trendyol: settlement yok → tahmini hakediş
  paymentLabel: string;
  district: string | null;
  status: string;
  account?: { name: string; color: string }; // Trendyol işletmesi (2+ hesapta)
}

const PAYMENT_LABELS: Record<PaymentKey, string> = {
  cash: "Nakit",
  card: "Kart",
  online: "Online",
  meal_card: "Yemek Kartı",
  iban: "Havale",
};

const TY_PAYMENT_MAP: Record<string, PaymentKey> = {
  card: "card",
  credit_card: "card",
  meal_card: "meal_card",
  ticket: "meal_card",
  online: "online",
  cash: "cash",
  on_delivery: "cash",
  iban: "iban",
};

const BRAND_LABELS: Record<string, string> = {
  multinet: "Multinet",
  setcard: "Setcard",
  pluxee: "Pluxee",
  sodexo: "Sodexo",
  edenred: "Edenred",
  tokenflex: "Tokenflex",
  metropol: "Metropol",
  ticket: "Ticket",
  other: "Diğer",
  "": "Diğer",
};

const ZERO_METRIC: OverviewMetric = {
  revenue: 0,
  net: 0,
  orderCount: 0,
  avgBasket: 0,
  cancelledCount: 0,
};

const ZERO_TOTALS: ChannelTotals = { revenue: 0, orderCount: 0, net: 0 };
function totalsFrom(m: OverviewMetric): ChannelTotals {
  return { revenue: m.revenue, orderCount: m.orderCount, net: m.net };
}

function tyPeriod(p: DashboardPeriod): "today" | "week" | "month" {
  if (p === "day") return "today";
  if (p === "week") return "week";
  return "month";
}

function refDateFor(period: DashboardPeriod, dayOffset: number): number {
  if (dayOffset <= 0) return Date.now();
  const unitDays = period === "day" ? 1 : period === "week" ? 7 : 30;
  return Date.now() - dayOffset * unitDays * 24 * 60 * 60 * 1000;
}

// Gün Sonu "Eline geçen net" ile aynı tanım (bkz. gun-sonu/meta.trendyolNet):
// bankaya yatacak online net + kapıda/kodla elden alınan net. Kapıda para da
// cebe girer; yalnız online'ı saymak Komuta'yı Gün Sonu'ndan düşük gösteriyordu.
function tyNet(ty: TrendyolDashboardStats): number {
  const e = ty.earnings;
  if (!e) return ty.finance?.netRevenue ?? 0;
  return e.totalBankNet + (e.onDelivery?.bankNet ?? 0);
}

function tyMetric(ty: TrendyolDashboardStats): OverviewMetric {
  const revenue = ty.revenue ?? 0;
  const orderCount = ty.orderCount ?? 0;
  return {
    revenue,
    net: tyNet(ty),
    orderCount,
    avgBasket: orderCount > 0 ? revenue / orderCount : 0,
    cancelledCount: ty.cancelledCount ?? 0,
  };
}

function mergeMetric(a: OverviewMetric, b: OverviewMetric): OverviewMetric {
  const revenue = a.revenue + b.revenue;
  const orderCount = a.orderCount + b.orderCount;
  return {
    revenue,
    net: a.net + b.net,
    orderCount,
    avgBasket: orderCount > 0 ? revenue / orderCount : 0,
    cancelledCount: a.cancelledCount + b.cancelledCount,
  };
}

function tyPaymentMap(items: { key: string; revenue: number }[]): Map<PaymentKey, number> {
  const map = new Map<PaymentKey, number>();
  for (const it of items) {
    const key = TY_PAYMENT_MAP[it.key] ?? "online";
    map.set(key, (map.get(key) ?? 0) + (it.revenue ?? 0));
  }
  return map;
}

// ─── Kanal kırılımı üreticileri ──────────────────────────────────────────────
// Üç kaynak: kendi (DB, DashboardOverview), Trendyol (API), Yemeksepeti
// (eklenti deposu, DashboardOverview şeklinde). Yoksa null.
type Sources = {
  own: DashboardOverview | null;
  ty: TrendyolDashboardStats | null;
  ys: DashboardOverview | null;
};

function buildSplitTrend({ own, ty, ys }: Sources, period: DashboardPeriod): SplitTrendPoint[] {
  const base = own ?? ys; // aynı dönem → aynı kovalar
  if (base) {
    const tmap = new Map<string, number>();
    if (period === "day")
      for (const h of ty?.hourly ?? []) tmap.set(`${String(h.hour).padStart(2, "0")}:00`, h.revenue);
    const omap = new Map((own?.trend ?? []).map((t) => [t.label, t.revenue]));
    const ymap = new Map((ys?.trend ?? []).map((t) => [t.label, t.revenue]));
    return base.trend.map((t) => ({
      label: t.label,
      own: omap.get(t.label) ?? 0,
      trendyol: tmap.get(t.label) ?? 0,
      yemeksepeti: ymap.get(t.label) ?? 0,
    }));
  }
  return (ty?.hourly ?? []).map((h) => ({
    label: `${String(h.hour).padStart(2, "0")}:00`,
    own: 0,
    trendyol: h.revenue,
    yemeksepeti: 0,
  }));
}

const zeroQty = (): ChannelQty => ({ quantity: 0, revenue: 0 });

function buildSplitProducts({ own, ty, ys }: Sources): SplitProduct[] {
  const map = new Map<string, { own: ChannelQty; trendyol: ChannelQty; yemeksepeti: ChannelQty }>();
  const add = (key: "own" | "trendyol" | "yemeksepeti", list: { name: string; quantity: number; revenue: number }[]) => {
    for (const p of list) {
      const e = map.get(p.name) ?? { own: zeroQty(), trendyol: zeroQty(), yemeksepeti: zeroQty() };
      e[key].quantity += p.quantity;
      e[key].revenue += p.revenue;
      map.set(p.name, e);
    }
  };
  add("own", own?.topProducts ?? []);
  add("trendyol", ty?.topProducts ?? []);
  add("yemeksepeti", ys?.topProducts ?? []);
  return [...map.entries()]
    .map(([name, d]) => ({
      name,
      quantity: d.own.quantity + d.trendyol.quantity + d.yemeksepeti.quantity,
      revenue: d.own.revenue + d.trendyol.revenue + d.yemeksepeti.revenue,
      ...d,
    }))
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 300);
}

function buildSplitPayments({ own, ty, ys }: Sources): SplitPayment[] {
  const map = new Map<PaymentKey, { own: number; trendyol: number; yemeksepeti: number }>();
  const bump = (key: PaymentKey, side: "own" | "trendyol" | "yemeksepeti", amount: number) => {
    const e = map.get(key) ?? { own: 0, trendyol: 0, yemeksepeti: 0 };
    e[side] += amount;
    map.set(key, e);
  };
  for (const p of own?.payments ?? []) bump(p.key, "own", p.amount);
  for (const [key, amount] of tyPaymentMap(ty?.paymentBreakdown ?? []).entries()) bump(key, "trendyol", amount);
  for (const p of ys?.payments ?? []) bump(p.key, "yemeksepeti", p.amount);
  return [...map.entries()]
    .map(([key, d]) => ({
      key,
      label: PAYMENT_LABELS[key],
      amount: d.own + d.trendyol + d.yemeksepeti,
      ...d,
    }))
    .filter((p) => p.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

// ─── Yemek kartı markası — Kendi (DB) ───────────────────────────────────────
async function ownMealCardBrands(
  period: DashboardPeriod,
  channel: Channel,
  dayOffset: number,
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (channel === "trendyol" || channel === "yemeksepeti") return map; // DB markası yok
  await connectDB();
  const w = periodWindows(period, dayOffset);
  const filter =
    channel === "all"
      ? {}
      : channel === "manual"
        ? { $or: [{ source: "manual" as const }, { source: { $exists: false } }] }
        : { source: channel };
  const rows = await OrderModel.find({
    ...filter,
    ...paymentMethodFilter("meal_card"),
    status: { $ne: "cancelled" },
    createdAt: { $gte: new Date(w.start), $lt: new Date(w.end) },
  })
    .select({ total: 1, "payment.method": 1, "payment.mealCardBrand": 1, "payment.split": 1 })
    .lean();
  for (const raw of rows) {
    const r = raw as unknown as { total: number; payment?: PaymentInfo };
    // Bölünmüş ödemede yalnız yemek kartı parçası sayılır.
    for (const part of paymentParts(r.payment, r.total)) {
      if (part.method !== "meal_card") continue;
      const brand = (part.mealCardBrand ?? r.payment?.mealCardBrand ?? "other").toLowerCase() || "other";
      map.set(brand, (map.get(brand) ?? 0) + part.amount);
    }
  }
  return map;
}

function buildMealCardBrands(ownMap: Map<string, number>, ty: TrendyolDashboardStats | null, ys: DashboardOverview | null): MealCardBrandRow[] {
  const tyMap = new Map<string, number>();
  for (const m of ty?.mealCardBreakdown ?? []) {
    const b = (m.brand ?? "other").toLowerCase() || "other";
    tyMap.set(b, (tyMap.get(b) ?? 0) + m.revenue);
  }
  // Yemeksepeti kapıda yemek kartı: marka bilgisi gelmiyor → "Diğer".
  const ysMap = new Map<string, number>();
  const ysMeal = ys?.payments.find((p) => p.key === "meal_card")?.amount ?? 0;
  if (ysMeal > 0) ysMap.set("other", ysMeal);
  const brands = new Set([...ownMap.keys(), ...tyMap.keys(), ...ysMap.keys()]);
  return [...brands]
    .map((b) => {
      const own = ownMap.get(b) ?? 0;
      const trendyol = tyMap.get(b) ?? 0;
      const yemeksepeti = ysMap.get(b) ?? 0;
      return {
        brand: b,
        label: BRAND_LABELS[b] ?? b.charAt(0).toUpperCase() + b.slice(1),
        own,
        trendyol,
        yemeksepeti,
        amount: own + trendyol + yemeksepeti,
      };
    })
    .filter((x) => x.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

function tyOps(ty: TrendyolDashboardStats | null): TrendyolOps {
  if (!ty || ty.error) return { available: false, orderCount: 0, delivered: 0, cancelled: 0 };
  return {
    available: true,
    orderCount: ty.orderCount ?? 0,
    delivered: ty.deliveredCount ?? 0,
    cancelled: ty.cancelledCount ?? 0,
  };
}

// ─── Base overview üreticisi (tek kanal ya da birleşik) ─────────────────────
function overviewBase(
  src: Sources,
  tyPrev: TrendyolDashboardStats | null,
  period: DashboardPeriod,
  dayOffset: number,
): KomutaOverviewBase {
  const tyM = src.ty ? tyMetric(src.ty) : ZERO_METRIC;
  const tyPrevM = tyPrev ? tyMetric(tyPrev) : ZERO_METRIC;
  const ownCur = src.own?.current ?? ZERO_METRIC;
  const ysCur = src.ys?.current ?? ZERO_METRIC;
  const current = mergeMetric(mergeMetric(ownCur, ysCur), tyM);
  const previous = mergeMetric(
    mergeMetric(src.own?.previous ?? ZERO_METRIC, src.ys?.previous ?? ZERO_METRIC),
    tyPrevM,
  );
  const splitProducts = buildSplitProducts(src);
  const splitPayments = buildSplitPayments(src);
  const splitTrend = buildSplitTrend(src, period);
  const channels = [
    ...(src.own?.channels ?? []).filter((c) => c.source !== "trendyol" && c.source !== "yemeksepeti"),
    ...(src.ys && ysCur.orderCount > 0
      ? [{ source: "yemeksepeti" as OrderSource, label: "Yemeksepeti", revenue: ysCur.revenue, orderCount: ysCur.orderCount }]
      : []),
    ...(src.ty ? [{ source: "trendyol" as OrderSource, label: "Trendyol", revenue: tyM.revenue, orderCount: tyM.orderCount }] : []),
  ].sort((a, b) => b.revenue - a.revenue);
  // Tek DB kanalında saatlik/günlük adet de korunur; birleşikte adet yok (Trendyol vermez).
  const single = !src.ty && (!src.own || !src.ys) ? (src.own ?? src.ys)! : null;
  const onlyTy = src.ty && !src.own && !src.ys ? src.ty : null;
  const trend = onlyTy
    ? (onlyTy.hourly ?? []).map((h) => ({
        label: `${String(h.hour).padStart(2, "0")}:00`,
        revenue: h.revenue,
        orders: h.orders,
      }))
    : single
    ? single.trend
    : splitTrend.map((t) => ({ label: t.label, revenue: t.own + t.trendyol + t.yemeksepeti, orders: 0 }));
  return {
    period,
    dayOffset,
    current,
    previous,
    trend,
    topProducts: splitProducts.slice(0, 5).map((p) => ({ name: p.name, quantity: p.quantity, revenue: p.revenue })),
    channels,
    payments: splitPayments.map((p) => ({ key: p.key, label: p.label, amount: p.amount })),
    splitTrend,
    splitProducts,
    splitPayments,
    breakdown: {
      own: src.own ? totalsFrom(ownCur) : ZERO_TOTALS,
      trendyol: src.ty ? totalsFrom(tyM) : ZERO_TOTALS,
      yemeksepeti: src.ys ? totalsFrom(ysCur) : ZERO_TOTALS,
    },
  };
}

export async function getKomutaOverview(
  period: DashboardPeriod = "day",
  channel: Channel = "all",
  dayOffset = 0,
): Promise<KomutaOverview> {
  // Yemeksepeti tek başına.
  if (channel === "yemeksepeti") {
    const ys = await getDashboardOverview(period, "yemeksepeti", dayOffset);
    const base = overviewBase({ own: null, ty: null, ys }, null, period, dayOffset);
    return { ...base, mealCardBrands: buildMealCardBrands(new Map(), null, ys), trendyolOps: tyOps(null) };
  }
  // Trendyol/Yemeksepeti dışı tek kanal.
  if (channel !== "all" && channel !== "trendyol") {
    const [own, ownMap] = await Promise.all([
      getDashboardOverview(period, channel, dayOffset),
      ownMealCardBrands(period, channel, dayOffset),
    ]);
    const base = overviewBase({ own, ty: null, ys: null }, null, period, dayOffset);
    return { ...base, mealCardBrands: buildMealCardBrands(ownMap, null, null), trendyolOps: tyOps(null) };
  }

  const tp = tyPeriod(period);
  const ref = refDateFor(period, dayOffset);
  const prevRef = refDateFor(period, dayOffset + 1); // delta için önceki eşit dönem

  if (channel === "trendyol") {
    const [ty, tyPrev] = await Promise.all([
      getTrendyolDashboardStats(tp, ref),
      getTrendyolDashboardStats(tp, prevRef),
    ]);
    const base = overviewBase({ own: null, ty, ys: null }, tyPrev, period, dayOffset);
    return { ...base, mealCardBrands: buildMealCardBrands(new Map(), ty, null), trendyolOps: tyOps(ty) };
  }

  // "Hepsi" — kendi (Yemeksepeti hariç) + Trendyol + Yemeksepeti.
  const [own, ys, ty, tyPrev, ownMap] = await Promise.all([
    getDashboardOverview(period, "all", dayOffset, { excludeYs: true }),
    getDashboardOverview(period, "yemeksepeti", dayOffset),
    getTrendyolDashboardStats(tp, ref),
    getTrendyolDashboardStats(tp, prevRef),
    ownMealCardBrands(period, "all", dayOffset),
  ]);
  const base = overviewBase({ own, ty, ys }, tyPrev, period, dayOffset);
  return { ...base, mealCardBrands: buildMealCardBrands(ownMap, ty, ys), trendyolOps: tyOps(ty) };
}

// ─── Birleşik sipariş listesi (KPI → siparişleri gör) ────────────────────────
function istHHMM(ms: number): string {
  const ist = new Date(ms + 3 * 60 * 60 * 1000);
  return `${String(ist.getUTCHours()).padStart(2, "0")}:${String(ist.getUTCMinutes()).padStart(2, "0")}`;
}

export interface OrdersFilter {
  method?: PaymentKey;
  productName?: string;
  district?: string;
  phone?: string; // kendi müşteri (telefon)
  trendyolId?: string; // Trendyol müşteri (grup id)
  // Trendyol işletmesi (satıcı ID) — Komuta işletme filtresi. Doğrudan çağrılarda
  // (sipariş listesi pencereleri) kapsam buradan kurulur; /api/komuta zaten kurar.
  account?: string | null;
}

function istDateLabel(ms: number): string {
  return new Date(ms).toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Istanbul",
  });
}

// ─── Bölge adı normalizasyonu ────────────────────────────────────────────────
// Kendi siparişlerde bölge adresten çıkan MAHALLE ("Safa"), Trendyol'da
// arşivdeki mahalle ("Safa Mah"). Eki atıp Türkçe başlık harfine çeviririz →
// iki kanal aynı anahtarda buluşur ("SAFA MAH." = "Safa Mahallesi" = "Safa").
function titleCaseTr(s: string): string {
  return s
    .toLocaleLowerCase("tr-TR")
    .replace(/(^|[\s-])(\p{L})/gu, (_m, pre: string, ch: string) => pre + ch.toLocaleUpperCase("tr-TR"));
}

// Bölge adı çıkmayan siparişlerin kovası (Bölge Dağılımı + tıklama filtresi).
const REGION_UNKNOWN = "Belirtilmemiş";

function normalizeRegion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw
    .replace(/\s+(mahallesi|mahalle|mah|mh)\.?\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return s ? titleCaseTr(s) : null;
}

// ─── Trendyol sipariş arşivi (dönem) ─────────────────────────────────────────
// Komuta'nın sipariş listeleri ve bölge/saat analizi Trendyol'u arşivden okur:
// içerik, mahalle, hakediş, ödeme kalıcı ve kendi siparişlerle aynı dönem
// penceresinde. Bugünü içeren görünümde arşiv en fazla 1 dk bayat olur.
interface TyArchiveRow {
  orderNumber: string;
  customerId?: number | null;
  customerName?: string | null;
  packageStatus?: string | null;
  neighborhood?: string | null;
  district?: string | null;
  lines?: { name?: string | null; quantity?: number | null }[] | null;
  totalPrice?: number | null;
  netTotal?: number | null;
  netRevenue?: number | null;
  paymentKey?: string | null;
  mealCardBrand?: string | null;
  mealCardSource?: string | null;
  packageCreationDate?: Date | null;
  supplierId?: number | null;
}

async function tyArchiveOrders(period: DashboardPeriod, dayOffset: number): Promise<TyArchiveRow[]> {
  await ensureTrendyolArchiveFresh(dayOffset === 0 ? { maxAgeMs: LIVE_MAX_AGE_MS } : {});
  await connectDB();
  const w = periodWindows(period, dayOffset);
  return (await TrendyolOrderModel.find({
    packageCreationDate: { $gte: new Date(w.start), $lt: new Date(w.end) },
  })
    .select({
      orderNumber: 1,
      customerId: 1,
      customerName: 1,
      packageStatus: 1,
      neighborhood: 1,
      district: 1,
      lines: 1,
      totalPrice: 1,
      netTotal: 1,
      netRevenue: 1,
      paymentKey: 1,
      mealCardBrand: 1,
      mealCardSource: 1,
      packageCreationDate: 1,
      supplierId: 1,
    })
    .sort({ packageCreationDate: -1 })
    .lean()) as unknown as TyArchiveRow[];
}

function tyRegion(d: TyArchiveRow): string | null {
  return normalizeRegion(d.neighborhood) ?? normalizeRegion(d.district);
}

function tyIsCancelled(d: TyArchiveRow): boolean {
  return d.packageStatus === "Cancelled" || d.packageStatus === "UnSupplied";
}

function tyPaymentLabel(d: TyArchiveRow): string {
  return archivedPaymentLabel(d);
}

// Filtre eşlemesi çubuk kategorileriyle BİREBİR aynı (ham anahtar → TY_PAYMENT_MAP).
function mapTyArchiveOrders(
  orders: TyArchiveRow[],
  f: OrdersFilter,
  label: Awaited<ReturnType<typeof trendyolAccountLabeler>>,
): KomutaOrderRow[] {
  return orders
    .filter((o) => {
      if (f.method && (TY_PAYMENT_MAP[o.paymentKey ?? "online"] ?? "online") !== f.method) return false;
      if (f.productName && !(o.lines ?? []).some((l) => l.name === f.productName)) return false;
      if (f.district && (tyRegion(o) ?? REGION_UNKNOWN) !== (normalizeRegion(f.district) ?? REGION_UNKNOWN))
        return false;
      // Müşteri: Trendyol'da grup id ile süz (telefon maskeli olabilir).
      if (f.trendyolId && String(o.customerId ?? "") !== f.trendyolId) return false;
      // phone tek başına (trendyolId yokken) own müşteri demektir → TY hariç tut.
      if (f.phone && !f.trendyolId) return false;
      return true;
    })
    .map((o) => {
      const ms = o.packageCreationDate ? new Date(o.packageCreationDate).getTime() : 0;
      const { net, estimated } = archivedNet(o);
      return {
        id: null,
        orderNumber: o.orderNumber,
        channel: "trendyol" as const,
        customerName: o.customerName || "Trendyol müşterisi",
        time: istHHMM(ms),
        dateLabel: istDateLabel(ms),
        createdAt: ms,
        total: o.totalPrice ?? 0,
        net: tyIsCancelled(o) ? 0 : net,
        netEstimated: estimated,
        paymentLabel: tyPaymentLabel(o),
        district: tyRegion(o),
        status: o.packageStatus ?? "",
        account: label(o.supplierId),
      };
    });
}

// Kendi (DB) kaynak filtresi (Trendyol dışı).
function ownSourceFilter(channel: Channel): Record<string, unknown> {
  return channel === "all"
    ? {}
    : channel === "manual"
      ? { $or: [{ source: "manual" }, { source: { $exists: false } }] }
      : { source: channel };
}

// Kendi (DB) — ürün ve/veya bölgeye göre siparişler.
async function ownFilteredOrders(
  period: DashboardPeriod,
  channel: Channel,
  dayOffset: number,
  f: OrdersFilter,
): Promise<KomutaOrderRow[]> {
  if (channel === "trendyol") return [];
  await connectDB();
  const w = periodWindows(period, dayOffset);
  const query: Record<string, unknown> = {
    ...ownSourceFilter(channel),
    ...(f.productName ? { "items.product.name": f.productName } : {}),
    ...(f.method ? paymentMethodFilter(f.method) : {}),
    ...(f.phone ? { "customer.phone": { $regex: escapeRegex(f.phone) + "$" } } : {}),
    status: { $ne: "cancelled" },
    createdAt: { $gte: new Date(w.start), $lt: new Date(w.end) },
  };
  // Bölge filtresi Bölge Dağılımı ile BİREBİR aynı kuralla (ownRegionName →
  // normalize ad, bulunamazsa "Belirtilmemiş") JS'te uygulanır; bu yüzden bölge
  // süzülürken limit süzmeden SONRA.
  const rows = await OrderModel.find(query)
    .select({
      id: 1,
      orderNumber: 1,
      status: 1,
      total: 1,
      createdAt: 1,
      "customer.name": 1,
      "customer.district": 1,
      "customer.address": 1,
      "payment.method": 1,
      "payment.split": 1,
    })
    .sort({ createdAt: -1 })
    .limit(f.district ? 5000 : 300)
    .lean();
  type OwnRow = {
    id: string;
    orderNumber: number;
    status: string;
    total: number;
    createdAt: Date | string;
    customer?: { name?: string; district?: string; address?: string };
    payment?: PaymentInfo;
  };
  const wanted = f.district ? normalizeRegion(f.district) ?? REGION_UNKNOWN : null;
  const matched = (rows as unknown as OwnRow[])
    .filter((o) => !wanted || (ownRegionName(o) ?? REGION_UNKNOWN) === wanted)
    .slice(0, 300);
  return matched.map((o) => {
    const ms = o.createdAt instanceof Date ? o.createdAt.getTime() : new Date(o.createdAt).getTime();
    const method = o.payment?.method;
    return {
      id: o.id,
      orderNumber: String(o.orderNumber),
      channel: "own" as const,
      customerName: o.customer?.name ?? "—",
      time: istHHMM(ms),
      dateLabel: istDateLabel(ms),
      createdAt: ms,
      total: o.total,
      net: 0,
      paymentLabel: isSplitPayment(o.payment)
        ? paymentParts(o.payment, o.total)
            .map((p) => PAYMENT_LABELS[p.method as PaymentKey] ?? p.method)
            .join(" + ")
        : method
          ? PAYMENT_LABELS[method as PaymentKey] ?? "—"
          : "—",
      district: ownRegionName(o),
      status: o.status,
    };
  });
}

export async function getKomutaPeriodOrders(
  period: DashboardPeriod = "day",
  channel: Channel = "all",
  dayOffset = 0,
  opts: OrdersFilter = {},
): Promise<KomutaOrderRow[]> {
  const account = opts.account && /^\d{1,20}$/.test(opts.account) ? opts.account : null;
  return runWithTrendyolScope(account, () =>
    komutaPeriodOrders(period, channel, dayOffset, opts),
  );
}

async function komutaPeriodOrders(
  period: DashboardPeriod,
  channel: Channel,
  dayOffset: number,
  opts: OrdersFilter,
): Promise<KomutaOrderRow[]> {
  const wantOwn = channel !== "trendyol";
  const wantTy = channel === "all" || channel === "trendyol";

  const filtered = !!(opts.productName || opts.district || opts.phone);
  const ownP: Promise<KomutaOrderRow[]> = !wantOwn
    ? Promise.resolve([])
    : filtered
      ? Promise.all([
          ownFilteredOrders(period, channel, dayOffset, opts),
          ysFilteredOrders(period, channel, dayOffset, opts),
        ]).then(([a, b]) => [...a, ...b])
      : opts.trendyolId // sadece Trendyol müşterisi → kendi siparişi yok
        ? Promise.resolve([])
        : getPeriodOrders(period, channel === "all" ? "all" : channel, dayOffset, opts.method).then(
          (rows) =>
            rows.map((o) => ({
              id: o.source === "yemeksepeti" ? o.id.replace(/^ysarch-/, "") : o.id,
              orderNumber: o.source === "yemeksepeti" ? (o.orderCode ?? String(o.orderNumber)) : String(o.orderNumber),
              channel: o.source === "yemeksepeti" ? ("yemeksepeti" as const) : ("own" as const),
              netEstimated: o.netEstimated,
              customerName: o.customerName,
              time: o.time,
              dateLabel: istDateLabel(o.createdAt),
              createdAt: o.createdAt,
              total: o.total,
              net: o.net,
              paymentLabel: o.paymentLabel,
              district: o.district,
              status: o.status,
            })),
        );
  const tyP = !wantTy ? Promise.resolve([] as TyArchiveRow[]) : tyArchiveOrders(period, dayOffset);

  const [own, tyOrders] = await Promise.all([ownP, tyP]);
  const ty = mapTyArchiveOrders(tyOrders, opts, await trendyolAccountLabeler());

  return [...own, ...ty].sort((a, b) => b.createdAt - a.createdAt);
}

// Yemeksepeti — ürün / bölge / müşteri (telefon) / ödeme süzgeçli siparişler.
async function ysFilteredOrders(
  period: DashboardPeriod,
  channel: Channel,
  dayOffset: number,
  f: OrdersFilter,
): Promise<KomutaOrderRow[]> {
  if (channel !== "all" && channel !== "yemeksepeti") return [];
  if (f.trendyolId && !f.phone) return [];
  const w = periodWindows(period, dayOffset);
  const wanted = f.district ? normalizeRegion(f.district) ?? REGION_UNKNOWN : null;
  const phone = f.phone ? normPhone(f.phone) : null;
  const rows = await ysOverviewRows(w.start, w.end);
  return rows
    .filter((o) => {
      if (o.status === "cancelled") return false;
      if (f.method && o.payment.method !== f.method) return false;
      if (f.productName && !o.items.some((i) => i.product.name === f.productName)) return false;
      if (wanted && (normalizeRegion(o.customer.district) ?? REGION_UNKNOWN) !== wanted) return false;
      if (phone && normPhone(o.customer.phone) !== phone) return false;
      return true;
    })
    .map((o) => ysOrderRow(o));
}

function ysOrderRow(o: YsOverviewRow): KomutaOrderRow {
  const ms = o.createdAt.getTime();
  return {
    id: o.id.replace(/^ysarch-/, ""),
    orderNumber: o.orderCode,
    channel: "yemeksepeti",
    customerName: o.customer.name,
    time: istHHMM(ms),
    dateLabel: istDateLabel(ms),
    createdAt: ms,
    total: o.total,
    net: o.ysNet,
    netEstimated: o.ysEstimated,
    paymentLabel: `Yemeksepeti · ${PAYMENT_LABELS[o.payment.method as PaymentKey] ?? "—"}`,
    district: normalizeRegion(o.customer.district),
    status: o.status,
  };
}

// ─── Operasyon: bölge dağılımı + saat bazlı yoğunluk (kanal kırılımlı) ────────
function istHour(ms: number): number {
  return new Date(ms + 3 * 60 * 60 * 1000).getUTCHours();
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Adres metninden mahalle çıkarır ("Atatürk Mah. 5. Sok" → "Atatürk").
// Kendi siparişlerinde district boş olabilir (pin atılıyor) ama adres dolu;
// kullanıcının yazdığı adresten bölgeyi türetiriz (reverse-geocode yok).
function extractNeighborhood(address: string | undefined): string | null {
  if (!address) return null;
  const tokens = address.split(/[\s,]+/).filter(Boolean);
  const idx = tokens.findIndex((t) => /^(mah|mahalle|mahallesi|mh)\.?$/i.test(t));
  if (idx <= 0) return null;
  const before: string[] = [];
  for (let i = idx - 1; i >= 0 && before.length < 3; i--) {
    const t = tokens[i];
    if (/\d/.test(t) || !/[a-zçğıöşü]/i.test(t)) break;
    before.unshift(t);
  }
  return before.length ? before.join(" ") : null;
}

// Bir siparişin bölge adı: önce district, yoksa adresten mahalle (normalize).
function ownRegionName(o: { customer?: { district?: string; address?: string } }): string | null {
  const d = (o.customer?.district ?? "").trim();
  return normalizeRegion(d || extractNeighborhood(o.customer?.address));
}

export interface KomutaRegionRow {
  name: string;
  own: number;
  trendyol: number;
  yemeksepeti: number;
  total: number;
  ownRevenue: number;
  trendyolRevenue: number;
  yemeksepetiRevenue: number;
  revenue: number;
}
export interface KomutaHourRow {
  hour: number;
  own: number;
  trendyol: number;
  yemeksepeti: number;
}
export interface KomutaOperations {
  regions: KomutaRegionRow[];
  hourly: KomutaHourRow[];
}

type Ch3 = "own" | "trendyol" | "yemeksepeti";

export async function getKomutaOperations(
  period: DashboardPeriod = "day",
  channel: Channel = "all",
  dayOffset = 0,
): Promise<KomutaOperations> {
  const wantOwn = channel !== "trendyol" && channel !== "yemeksepeti";
  const wantTy = channel === "all" || channel === "trendyol";
  const wantYs = channel === "all" || channel === "yemeksepeti";
  const w = periodWindows(period, dayOffset);

  const ownP = wantOwn
    ? (async () => {
        await connectDB();
        return OrderModel.find({
          ...ownSourceFilter(channel),
          status: { $ne: "cancelled" },
          createdAt: { $gte: new Date(w.start), $lt: new Date(w.end) },
        })
          .select({ createdAt: 1, total: 1, "customer.district": 1, "customer.address": 1 })
          .lean() as Promise<unknown[]>;
      })()
    : Promise.resolve([] as unknown[]);
  const tyP = wantTy ? tyArchiveOrders(period, dayOffset) : Promise.resolve([] as TyArchiveRow[]);
  const ysP = wantYs
    ? ysOverviewRows(w.start, w.end).then((r) => r.filter((o) => o.status !== "cancelled"))
    : Promise.resolve([] as YsOverviewRow[]);

  const [ownRows, tyOrders, ysOrders] = await Promise.all([ownP, tyP, ysP]);

  const zero = () => ({ own: 0, trendyol: 0, yemeksepeti: 0 });
  const regionMap = new Map<string, { n: Record<Ch3, number>; rev: Record<Ch3, number> }>();
  const hourMap = new Map<number, Record<Ch3, number>>();
  const bumpRegion = (name: string, ch: Ch3, amount: number) => {
    const e = regionMap.get(name) ?? { n: zero(), rev: zero() };
    e.n[ch]++;
    e.rev[ch] += amount;
    regionMap.set(name, e);
  };
  const bumpHour = (h: number, ch: Ch3) => {
    const e = hourMap.get(h) ?? zero();
    e[ch]++;
    hourMap.set(h, e);
  };

  // Bölge adı çıkmayan (district boş + adreste mahalle yok) siparişler düşmesin;
  // toplam gerçek sayıya eşit kalsın diye "Belirtilmemiş" kovasına yazılır.
  const UNKNOWN = REGION_UNKNOWN;
  for (const raw of ownRows) {
    const o = raw as {
      createdAt: Date | string;
      total?: number;
      customer?: { district?: string; address?: string };
    };
    const ms = o.createdAt instanceof Date ? o.createdAt.getTime() : new Date(o.createdAt).getTime();
    bumpHour(istHour(ms), "own");
    bumpRegion(ownRegionName(o) ?? UNKNOWN, "own", o.total ?? 0);
  }
  for (const o of tyOrders) {
    if (tyIsCancelled(o) || !o.packageCreationDate) continue;
    bumpHour(istHour(new Date(o.packageCreationDate).getTime()), "trendyol");
    bumpRegion(tyRegion(o) ?? UNKNOWN, "trendyol", o.totalPrice ?? 0);
  }
  for (const o of ysOrders) {
    bumpHour(istHour(o.createdAt.getTime()), "yemeksepeti");
    bumpRegion(normalizeRegion(o.customer.district) ?? UNKNOWN, "yemeksepeti", o.total);
  }

  const regions = [...regionMap.entries()]
    .map(([name, v]) => ({
      name,
      own: v.n.own,
      trendyol: v.n.trendyol,
      yemeksepeti: v.n.yemeksepeti,
      total: v.n.own + v.n.trendyol + v.n.yemeksepeti,
      ownRevenue: v.rev.own,
      trendyolRevenue: v.rev.trendyol,
      yemeksepetiRevenue: v.rev.yemeksepeti,
      revenue: v.rev.own + v.rev.trendyol + v.rev.yemeksepeti,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 30);

  const hours = [...hourMap.keys()];
  const minH = hours.length ? Math.min(...hours) : 10;
  const maxH = hours.length ? Math.max(...hours) : 22;
  const hourly: KomutaHourRow[] = [];
  for (let h = minH; h <= maxH; h++) {
    const e = hourMap.get(h) ?? zero();
    hourly.push({ hour: h, ...e });
  }

  return { regions, hourly };
}

// ─── Müşteri: kendi + Trendyol birleşik (telefonla eşleştirme) ───────────────
function normPhone(p: string | null | undefined): string | null {
  if (!p) return null;
  const d = p.replace(/\D/g, "");
  if (!d) return null;
  return d.length >= 10 ? d.slice(-10) : d;
}

export interface KomutaCustomerRow {
  name: string;
  phone: string | null; // kendi / Yemeksepeti sipariş drill-down anahtarı
  trendyolId: string | null; // Trendyol sipariş drill-down anahtarı
  own: { revenue: number; orders: number };
  trendyol: { revenue: number; orders: number };
  yemeksepeti: { revenue: number; orders: number };
  total: number;
}
export interface KomutaCustomers {
  // both = birden fazla kanaldan sipariş veren müşteri
  segments: { onlyOwn: number; onlyTrendyol: number; onlyYemeksepeti: number; both: number };
  topCustomers: KomutaCustomerRow[];
}

type CustAgg = {
  name: string;
  phone: string | null;
  trendyolId: string | null;
  own: { revenue: number; orders: number };
  trendyol: { revenue: number; orders: number };
  yemeksepeti: { revenue: number; orders: number };
};

// Kendi ve Yemeksepeti müşterileri telefonla (Yemeksepeti gerçek numara verir),
// Trendyol müşterileri grup id ile gruplanır (Trendyol telefonu maskeli/proxy
// olabilir). Kesişim ("Birden fazla kanal") telefonlar eşleşince oluşur.
export async function getKomutaCustomers(
  period: DashboardPeriod = "day",
  channel: Channel = "all",
  dayOffset = 0,
): Promise<KomutaCustomers> {
  const wantOwn = channel !== "trendyol" && channel !== "yemeksepeti";
  const wantTy = channel === "all" || channel === "trendyol";
  const wantYs = channel === "all" || channel === "yemeksepeti";
  const w = periodWindows(period, dayOffset);

  const ownP = wantOwn
    ? (async () => {
        await connectDB();
        return OrderModel.find({
          ...ownSourceFilter(channel),
          status: { $ne: "cancelled" },
          createdAt: { $gte: new Date(w.start), $lt: new Date(w.end) },
        })
          .select({ total: 1, "customer.name": 1, "customer.phone": 1 })
          .lean() as Promise<unknown[]>;
      })()
    : Promise.resolve([] as unknown[]);
  const tyP = wantTy
    ? getTrendyolPeriodOrders(tyPeriod(period), refDateFor(period, dayOffset))
    : Promise.resolve([] as TrendyolPeriodOrder[]);
  const ysP = wantYs
    ? ysOverviewRows(w.start, w.end).then((r) => r.filter((o) => o.status !== "cancelled"))
    : Promise.resolve([] as YsOverviewRow[]);

  const [ownRows, tyOrders, ysOrders] = await Promise.all([ownP, tyP, ysP]);

  const empty = () => ({ revenue: 0, orders: 0 });
  const rows: CustAgg[] = [];
  const byPhone = new Map<string, CustAgg>();
  const phoneRow = (phone: string, name: string | undefined) => {
    let e = byPhone.get(phone);
    if (!e) {
      e = { name: name || "—", phone, trendyolId: null, own: empty(), trendyol: empty(), yemeksepeti: empty() };
      byPhone.set(phone, e);
      rows.push(e);
    } else if ((!e.name || e.name === "—") && name) e.name = name;
    return e;
  };

  // Kendi: telefon anahtarı.
  for (const raw of ownRows) {
    const o = raw as { total: number; customer?: { name?: string; phone?: string } };
    const phone = normPhone(o.customer?.phone);
    if (!phone) continue;
    const e = phoneRow(phone, o.customer?.name);
    e.own.revenue += o.total;
    e.own.orders++;
  }

  // Yemeksepeti: telefon anahtarı (kendi müşteriyle aynı numara → aynı satır).
  for (const o of ysOrders) {
    const phone = normPhone(o.customer.phone);
    if (!phone) continue;
    const e = phoneRow(phone, o.customer.name);
    e.yemeksepeti.revenue += o.total;
    e.yemeksepeti.orders++;
  }

  // Trendyol: müşteri id anahtarı; telefon own ile eşleşirse o satıra eklenir.
  const byTyKey = new Map<string, CustAgg>();
  for (const o of tyOrders) {
    if (o.status.toLowerCase().includes("cancel")) continue;
    const tyKey = o.customerId
      ? `id:${o.customerId}`
      : o.customerName
        ? `name:${o.customerName.toLowerCase()}`
        : null;
    if (!tyKey) continue;
    let e = byTyKey.get(tyKey);
    if (!e) {
      const phone = normPhone(o.customerPhone);
      const matched = phone ? byPhone.get(phone) : undefined; // own müşteriyle eşleşti mi
      if (matched) {
        e = matched;
        e.trendyolId = o.customerId ?? e.trendyolId;
      } else {
        e = {
          name: o.customerName || "—",
          phone: null,
          trendyolId: o.customerId,
          own: { revenue: 0, orders: 0 },
          trendyol: { revenue: 0, orders: 0 },
          yemeksepeti: { revenue: 0, orders: 0 },
        };
        rows.push(e);
      }
      byTyKey.set(tyKey, e);
    }
    e.trendyol.revenue += o.total;
    e.trendyol.orders++;
  }

  let onlyOwn = 0;
  let onlyTrendyol = 0;
  let onlyYemeksepeti = 0;
  let both = 0;
  for (const e of rows) {
    const has = [e.own.orders > 0, e.trendyol.orders > 0, e.yemeksepeti.orders > 0];
    const n = has.filter(Boolean).length;
    if (n > 1) both++;
    else if (has[0]) onlyOwn++;
    else if (has[1]) onlyTrendyol++;
    else if (has[2]) onlyYemeksepeti++;
  }

  const topCustomers: KomutaCustomerRow[] = rows
    .map((e) => ({
      name: e.name,
      phone: e.phone,
      trendyolId: e.trendyolId,
      own: e.own,
      trendyol: e.trendyol,
      yemeksepeti: e.yemeksepeti,
      total: e.own.revenue + e.trendyol.revenue + e.yemeksepeti.revenue,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 12);

  return { segments: { onlyOwn, onlyTrendyol, onlyYemeksepeti, both }, topCustomers };
}
