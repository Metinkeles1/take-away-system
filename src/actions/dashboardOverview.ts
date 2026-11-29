"use server";

// Sıfırdan, tek çağrılık dashboard veri katmanı. Amaç: bir işletme sahibinin
// "şu an / bu dönem ne durumdayım" sorusuna tek bakışta cevap. Dağınık çoklu
// action yerine seçilen döneme göre tek temiz sözleşme döndürür.

import { connectDB } from "@/lib/mongodb";
import OrderModel from "@/models/Order";
import { getAddressBook, geoForCustomer } from "@/lib/customers/geoByPhone";
import { type OrderSource, type PaymentInfo } from "@/types";
import {
  isSplitPayment,
  mealCardShare,
  paymentMethodFilter,
  paymentParts,
} from "@/lib/orders/paymentSplit";
import { istanbulDayStart } from "@/lib/datetime";
import { estimateOrderNet } from "@/lib/commission";
import { ysDistrict, ysFeeRatio, ysLines, ysMoney, ysOrdersBetween } from "@/lib/yemeksepeti/money";
import { type RegionPin } from "@/actions/trendyolRegions";
import {
  periodWindows,
  DAY_MS,
  ISTANBUL_OFFSET_MS,
  type DashboardPeriod,
} from "@/lib/dashboardPeriods";

export type PaymentKey = "cash" | "card" | "online" | "meal_card" | "iban";

const PAYMENT_LABELS: Record<PaymentKey, string> = {
  cash: "Nakit",
  card: "Kart",
  online: "Online",
  meal_card: "Yemek Kartı",
  iban: "Havale",
};

const CHANNEL_LABELS: Record<OrderSource, string> = {
  manual: "Telefon / Paket",
  trendyol: "Trendyol",
  getir: "Getir",
  yemeksepeti: "Yemeksepeti",
  migros: "Migros Yemek",
};

const MEAL_BRAND_LABELS: Record<string, string> = {
  multinet: "Multinet",
  setcard: "Setcard",
  pluxee: "Pluxee",
  edenred: "Edenred",
  tokenflex: "Tokenflex",
  metropol: "Metropol",
};

// Kaynak (kanal) Mongo filtresi — eski kayıtlarda source yok → manual sayılır.
function buildSourceFilter(
  source: OrderSource | "all",
): Record<string, unknown> {
  if (source === "all") return {};
  if (source === "manual") {
    return { $or: [{ source: "manual" }, { source: { $exists: false } }] };
  }
  return { source };
}

export interface OverviewMetric {
  revenue: number; // brüt ciro (iptal hariç)
  net: number; // tahmini net (komisyon sonrası)
  orderCount: number; // iptal hariç sipariş
  avgBasket: number; // ort. sepet
  cancelledCount: number;
}

export interface DashboardOverview {
  period: DashboardPeriod;
  dayOffset: number; // kaç dönem geriye (0=güncel, 1=bir önceki …)
  current: OverviewMetric;
  previous: OverviewMetric; // bir önceki eşit dönem (kıyas)
  trend: { label: string; revenue: number; orders: number }[];
  topProducts: { name: string; quantity: number; revenue: number }[];
  channels: { source: OrderSource; label: string; revenue: number; orderCount: number }[];
  // Ödeme yöntemi toplamları (yemek kartı tek satır — marka detayı modalda).
  payments: { key: PaymentKey; label: string; amount: number }[];
}

// Yemeksepeti siparişleri Order koleksiyonunda değil (eklentinin deposu
// YemeksepetiOrder). Komuta/dashboard'da aynı satır şekline çevrilir; net
// Yemeksepeti'nin kendi hakedişidir (kesinleşmemişse tahmini).
export interface YsOverviewRow {
  id: string;
  orderNumber: number;
  orderCode: string;
  status: string;
  total: number;
  source: "yemeksepeti";
  createdAt: Date;
  payment: PaymentInfo;
  items: { quantity: number; totalPrice: number; product: { name: string } }[];
  customer: { name: string; district?: string; phone?: string };
  ysNet: number;
  ysEstimated: boolean;
}

function wantsYs(source: OrderSource | "all"): boolean {
  return source === "all" || source === "yemeksepeti";
}

export async function ysOverviewRows(start: number, end: number): Promise<YsOverviewRow[]> {
  try {
    const [docs, ratio] = await Promise.all([ysOrdersBetween(new Date(start), new Date(end)), ysFeeRatio()]);
    return docs.map((d) => {
      const m = ysMoney(d, ratio);
      const delivered = d.deliveredAt || d.status === "PICKED_UP" || d.status === "DELIVERED";
      return {
        id: `ysarch-${d.orderId}`,
        orderNumber: Number(d.shortCode) || 0,
        orderCode: d.shortCode || d.orderId.split("-").pop() || d.orderId,
        status: m.cancelled ? "cancelled" : delivered ? "delivered" : "preparing",
        total: m.paid,
        source: "yemeksepeti" as const,
        createdAt: d.placedAt ? new Date(d.placedAt) : new Date(start),
        payment: { method: m.method } as PaymentInfo,
        items: ysLines(d).map((l) => ({ quantity: l.qty, totalPrice: l.amount, product: { name: l.name } })),
        customer: {
          name: d.customerName?.trim() || "Yemeksepeti müşterisi",
          district: ysDistrict(d) ?? undefined,
          phone: d.customerPhone ?? undefined,
        },
        ysNet: m.net,
        ysEstimated: !m.final,
      };
    });
  } catch (err) {
    console.warn("[overview yemeksepeti]", err);
    return [];
  }
}

// Bir sipariş kümesini OverviewMetric'e indirger (iptal hariç + net).
function reduceMetric(
  orders: { status: string; total: number; source?: OrderSource; mealShare: number; ysNet?: number }[],
): OverviewMetric {
  let revenue = 0;
  let net = 0;
  let orderCount = 0;
  let cancelledCount = 0;
  for (const o of orders) {
    if (o.status === "cancelled") {
      cancelledCount++;
      continue;
    }
    orderCount++;
    revenue += o.total;
    net += o.ysNet ?? estimateOrderNet(o.total, o.source, o.mealShare);
  }
  return {
    revenue,
    net,
    orderCount,
    avgBasket: orderCount > 0 ? revenue / orderCount : 0,
    cancelledCount,
  };
}

export async function getDashboardOverview(
  period: DashboardPeriod = "day",
  source: OrderSource | "all" = "all",
  dayOffset = 0,
  // Komuta Yemeksepeti'yi ayrı kanal olarak kendisi çeker → "Kendi"ye katma.
  opts: { excludeYs?: boolean } = {},
): Promise<DashboardOverview> {
  await connectDB();

  const w = periodWindows(period, dayOffset);
  const sourceFilter = buildSourceFilter(source);

  // Mevcut dönem: ürün/kanal/ödeme/bölge detayı için zengin select.
  // Önceki dönem: sadece kıyas → hafif select.
  const [curDb, prevDb, ysCur, ysPrev] = await Promise.all([
    OrderModel.find({
      ...sourceFilter,
      createdAt: { $gte: new Date(w.start), $lt: new Date(w.end) },
    })
      .select({
        status: 1,
        total: 1,
        source: 1,
        createdAt: 1,
        "payment.method": 1,
        "payment.split": 1,
        "items.quantity": 1,
        "items.totalPrice": 1,
        "items.product.name": 1,
      })
      .lean(),
    OrderModel.find({
      ...sourceFilter,
      createdAt: { $gte: new Date(w.prevStart), $lt: new Date(w.prevEnd) },
    })
      .select({ status: 1, total: 1, source: 1, "payment.method": 1, "payment.split": 1 })
      .lean(),
    wantsYs(source) && !opts.excludeYs ? ysOverviewRows(w.start, w.end) : Promise.resolve([]),
    wantsYs(source) && !opts.excludeYs ? ysOverviewRows(w.prevStart, w.prevEnd) : Promise.resolve([]),
  ]);
  const curOrders = [...curDb, ...ysCur] as unknown[];
  const prevOrders = [...prevDb, ...ysPrev] as unknown[];

  // ─── Kıyas için metrikler ───────────────────────────────────
  const norm = (o: unknown) => {
    const r = o as {
      status: string;
      total: number;
      source?: OrderSource;
      payment?: PaymentInfo;
      ysNet?: number;
    };
    return {
      status: r.status,
      total: r.total,
      source: r.source,
      mealShare: mealCardShare(r.payment, r.total),
      ysNet: r.ysNet,
    };
  };

  const current = reduceMetric(curOrders.map(norm));
  const previous = reduceMetric(prevOrders.map(norm));

  // ─── Trend buckets ──────────────────────────────────────────
  const trendMap = new Map<number, { revenue: number; orders: number }>();
  const bucketKeys: number[] = [];
  if (w.buckets === "hour") {
    for (let h = 0; h < 24; h++) {
      trendMap.set(h, { revenue: 0, orders: 0 });
      bucketKeys.push(h);
    }
  } else {
    // Pencere başından itibaren gün gün (offset>0'da da doğru).
    for (let i = 0; i < w.days; i++) {
      const dayStart = w.start + i * DAY_MS;
      trendMap.set(dayStart, { revenue: 0, orders: 0 });
      bucketKeys.push(dayStart);
    }
  }

  // ─── Ürün / kanal / ödeme / bölge toplulaştırma (mevcut dönem) ──
  const productMap = new Map<string, { quantity: number; revenue: number }>();
  const channelMap = new Map<OrderSource, { revenue: number; orderCount: number }>();
  const paymentMap = new Map<PaymentKey, number>();

  for (const raw of curOrders) {
    const o = raw as unknown as {
      status: string;
      total: number;
      source?: OrderSource;
      createdAt: Date | string;
      payment?: PaymentInfo;
      items?: { quantity: number; totalPrice: number; product?: { name?: string } }[];
    };
    if (o.status === "cancelled") continue;

    const src = (o.source ?? "manual") as OrderSource;
    const ch = channelMap.get(src) ?? { revenue: 0, orderCount: 0 };
    ch.revenue += o.total;
    ch.orderCount++;
    channelMap.set(src, ch);

    // Bölünmüş ödeme her yönteme kendi payı kadar yazılır.
    for (const part of paymentParts(o.payment, o.total)) {
      const m = part.method as PaymentKey;
      paymentMap.set(m, (paymentMap.get(m) ?? 0) + part.amount);
    }

    for (const it of o.items ?? []) {
      const name = it.product?.name ?? "—";
      const p = productMap.get(name) ?? { quantity: 0, revenue: 0 };
      p.quantity += it.quantity;
      p.revenue += it.totalPrice;
      productMap.set(name, p);
    }

    // Trend bucket
    const ms =
      o.createdAt instanceof Date ? o.createdAt.getTime() : new Date(o.createdAt).getTime();
    if (w.buckets === "hour") {
      const hour = new Date(ms + ISTANBUL_OFFSET_MS).getUTCHours();
      const b = trendMap.get(hour);
      if (b) {
        b.revenue += o.total;
        b.orders++;
      }
    } else {
      // Siparişin Istanbul günü başlangıcını bul
      const istDayStart = istanbulDayStart(ms).getTime();
      const b = trendMap.get(istDayStart);
      if (b) {
        b.revenue += o.total;
        b.orders++;
      }
    }
  }

  const trend = bucketKeys.map((key) => {
    const b = trendMap.get(key)!;
    const label =
      w.buckets === "hour"
        ? `${String(key).padStart(2, "0")}:00`
        : new Date(key + ISTANBUL_OFFSET_MS).toLocaleDateString("tr-TR", { timeZone: "UTC",
            day: "numeric",
            month: "short",
          });
    return { label, revenue: b.revenue, orders: b.orders };
  });

  // Komuta merge'i için tam liste; tüketiciler kendi limitini uygular.
  const topProducts = [...productMap.entries()]
    .map(([name, d]) => ({ name, ...d }))
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 300);

  const channels = [...channelMap.entries()]
    .map(([src, d]) => ({
      source: src,
      label: CHANNEL_LABELS[src] ?? src,
      revenue: d.revenue,
      orderCount: d.orderCount,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  // Ödeme listesi — yemek kartı tek toplam (marka detayı modalda).
  const payments = (Object.keys(PAYMENT_LABELS) as PaymentKey[])
    .map((method) => ({
      key: method,
      label: PAYMENT_LABELS[method],
      amount: paymentMap.get(method) ?? 0,
    }))
    .filter((p) => p.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  return {
    period,
    dayOffset: Math.max(0, Math.min(365, Math.floor(dayOffset))),
    current,
    previous,
    trend,
    topProducts,
    channels,
    payments,
  };
}

// ─── Dönem siparişleri (KPI kartına tıklayınca açılan liste) ────────────────
const METHOD_LABELS: Record<PaymentKey, string> = PAYMENT_LABELS;

export interface PeriodOrderRow {
  id: string;
  orderNumber: number;
  customerName: string;
  district: string | null;
  time: string; // HH:MM (Istanbul)
  createdAt: number; // ms
  total: number;
  net: number;
  paymentLabel: string; // "Nakit" / "Yemek K. · Multinet" …
  status: string;
  // Yemeksepeti satırı (id = "ysarch-<orderId>"): kısa no + hakediş tahmini mi.
  source?: "yemeksepeti";
  orderCode?: string;
  netEstimated?: boolean;
}

export async function getPeriodOrders(
  period: DashboardPeriod = "day",
  source: OrderSource | "all" = "all",
  dayOffset = 0,
  method?: PaymentKey, // verilirse sadece o ödeme yöntemi
  opts: { excludeYs?: boolean } = {},
): Promise<PeriodOrderRow[]> {
  await connectDB();

  const w = periodWindows(period, dayOffset);
  const ysP = wantsYs(source) && !opts.excludeYs
    ? ysOverviewRows(w.start, w.end).then((rows) =>
        rows.filter((r) => !method || r.payment.method === method),
      )
    : Promise.resolve([] as YsOverviewRow[]);
  const dbOrders = await OrderModel.find({
    ...buildSourceFilter(source),
    createdAt: { $gte: new Date(w.start), $lt: new Date(w.end) },
    ...(method ? paymentMethodFilter(method) : {}),
  })
    .select({
      id: 1,
      orderNumber: 1,
      status: 1,
      total: 1,
      source: 1,
      createdAt: 1,
      "customer.name": 1,
      "customer.district": 1,
      "payment.method": 1,
      "payment.split": 1,
      "payment.mealCardBrand": 1,
    })
    .sort({ createdAt: -1 })
    .limit(300)
    .lean();
  const orders = [...dbOrders, ...(await ysP)] as unknown[];

  return orders.map((raw) => {
    const o = raw as unknown as {
      id: string;
      orderNumber: number;
      status: string;
      total: number;
      source?: OrderSource;
      createdAt: Date | string;
      customer?: { name?: string; district?: string };
      payment?: PaymentInfo;
      ysNet?: number;
      ysEstimated?: boolean;
      orderCode?: string;
    };
    const ms =
      o.createdAt instanceof Date ? o.createdAt.getTime() : new Date(o.createdAt).getTime();
    const ist = new Date(ms + ISTANBUL_OFFSET_MS);
    const time = `${String(ist.getUTCHours()).padStart(2, "0")}:${String(
      ist.getUTCMinutes(),
    ).padStart(2, "0")}`;

    const method = o.payment?.method;
    const paymentLabel = isSplitPayment(o.payment)
      ? paymentParts(o.payment, o.total)
          .map((p) => METHOD_LABELS[p.method as PaymentKey] ?? p.method)
          .join(" + ")
      : method === "meal_card"
        ? `Yemek K. · ${MEAL_BRAND_LABELS[(o.payment?.mealCardBrand ?? "").toLowerCase()] ?? "Diğer"}`
        : method
          ? METHOD_LABELS[method]
          : "—";

    const isYs = o.source === "yemeksepeti" && o.ysNet != null;
    return {
      id: o.id,
      orderNumber: o.orderNumber,
      customerName: o.customer?.name ?? "—",
      district: (o.customer?.district ?? "").trim() || null,
      time,
      createdAt: ms,
      total: o.total,
      net: isYs
        ? o.ysNet!
        : estimateOrderNet(o.total, o.source, mealCardShare(o.payment as PaymentInfo | undefined, o.total)),
      paymentLabel: isYs ? `Yemeksepeti · ${paymentLabel}` : paymentLabel,
      status: o.status,
      ...(isYs ? { source: "yemeksepeti" as const, orderCode: o.orderCode, netEstimated: o.ysEstimated } : {}),
    };
  })
    .sort((a, b) => b.createdAt - a.createdAt);
}

// ─── Sipariş pinleri (harita) ───────────────────────────────────────────────
// Siparişin kendi geo'su yoksa müşteri kaydındaki (telefon) pini kullan —
// kurye/sipariş ekranlarıyla aynı fallback. Pin yoksa harita dışında kalır.
export interface OverviewPins {
  pins: RegionPin[];
  pinnedCount: number;
  totalOrders: number;
  bounds?: { minLat: number; maxLat: number; minLng: number; maxLng: number };
}

function finiteCoord(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n === 0) return null;
  return n;
}

export async function getOverviewPins(
  period: DashboardPeriod = "day",
  source: OrderSource | "all" = "all",
  dayOffset = 0,
): Promise<OverviewPins> {
  await connectDB();

  const w = periodWindows(period, dayOffset);
  const orders = await OrderModel.find({
    ...buildSourceFilter(source),
    createdAt: { $gte: new Date(w.start), $lt: new Date(w.end) },
    status: { $ne: "cancelled" },
  })
    .select({
      id: 1,
      orderNumber: 1,
      status: 1,
      total: 1,
      createdAt: 1,
      "customer.phone": 1,
      "customer.address": 1,
      "customer.addressDetail": 1,
      "customer.addressId": 1,
      "customer.district": 1,
      "customer.geo": 1,
    })
    .sort({ createdAt: -1 })
    .lean();

  type Row = {
    id: string;
    orderNumber: number;
    status: string;
    total: number;
    createdAt: Date | string;
    customer?: {
      phone?: string;
      address?: string;
      addressDetail?: string;
      addressId?: string;
      district?: string;
      geo?: { lat?: number; lng?: number };
    };
  };
  const rows = orders as unknown as Row[];

  // Kendi geo'su olmayan siparişler için müşterinin o adresine kayıtlı pin.
  const phonesNeedingGeo = [
    ...new Set(
      rows
        .filter((o) => finiteCoord(o.customer?.geo?.lat) === null)
        .map((o) => o.customer?.phone)
        .filter((p): p is string => !!p),
    ),
  ];
  const addressBook =
    phonesNeedingGeo.length > 0 ? await getAddressBook(phonesNeedingGeo) : new Map();

  const pins: RegionPin[] = [];
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;

  for (const o of rows) {
    let lat = finiteCoord(o.customer?.geo?.lat);
    let lng = finiteCoord(o.customer?.geo?.lng);
    if (lat === null || lng === null) {
      const fb = o.customer ? geoForCustomer(addressBook, o.customer) : undefined;
      const fbLat = finiteCoord(fb?.lat);
      const fbLng = finiteCoord(fb?.lng);
      if (fbLat !== null && fbLng !== null) {
        lat = fbLat;
        lng = fbLng;
      }
    }
    if (lat === null || lng === null) continue;

    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;

    const ms =
      o.createdAt instanceof Date ? o.createdAt.getTime() : new Date(o.createdAt).getTime();
    pins.push({
      id: o.id,
      orderNumber: `${o.orderNumber}`,
      lat,
      lng,
      district: (o.customer?.district ?? "").trim() || undefined,
      neighborhood: undefined,
      total: o.total,
      status: o.status,
      createdAt: ms,
    });
  }

  return {
    pins,
    pinnedCount: pins.length,
    totalOrders: rows.length,
    bounds: pins.length > 0 ? { minLat, maxLat, minLng, maxLng } : undefined,
  };
}
