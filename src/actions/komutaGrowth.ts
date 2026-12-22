"use server";

// Komuta › Gelişim veri katmanı — platformların, Trendyol işletmelerinin ve
// ürünlerin haftalık seyri. Kaynak yalnız kendi veritabanımız (Order +
// TrendyolOrder arşivi + YemeksepetiOrder); Trendyol'a istek atmaz, senkron
// tetiklemez. Trend hesabı istemcide (lib/dashboard/growth).

import { connectDB } from "@/lib/mongodb";
import OrderModel from "@/models/Order";
import TrendyolOrderModel from "@/models/TrendyolOrder";
import YemeksepetiOrderModel from "@/models/YemeksepetiOrder";
import { istanbulDayStart } from "@/lib/datetime";
import { DAY_MS, ISTANBUL_OFFSET_MS } from "@/lib/dashboardPeriods";
import { getAllTrendyolAccounts } from "@/lib/integrations/trendyol/accounts";
import { productKey } from "@/lib/performanceNames";
import { ysLines, ysMoney, YS_MONEY_FIELDS, type YsPeriodDoc } from "@/lib/yemeksepeti/money";
import { DETAIL_WEEKS, type WeekValues } from "@/lib/dashboard/growth";

const WEEKS = 40; // 4 haftalık görünümde 10 nokta
const WEEK_MS = 7 * DAY_MS;
const CUSTOMER_HISTORY_MS = 12 * WEEK_MS; // bundan kısa geçmişte herkes "yeni" görünür
const MIN_PRODUCT_QTY = 5; // tüm dönemde bundan az satan ürün listeye girmez
const YS_CANCEL = /CANCEL|REJECT|EXPIRED/i;

export interface GrowthSource {
  id: string; // "own" | "yemeksepeti" | "ty:<satıcı ID>"
  platform: "own" | "trendyol" | "yemeksepeti";
  name: string;
  color: string | null; // Trendyol işletmesinin rozet rengi
  orders: WeekValues;
  /** Müşterinin ödediği (₺). */
  revenue: WeekValues;
  /** Son DETAIL_WEEKS hafta (eskiden yeniye) × 168 dilim: haftanın günü (0=Pazar) × 24 + saat. */
  slots: number[][];
  /** Aynı haftalarda ilk kez / tekrar sipariş verenler; geçmişi kısa kaynakta null. */
  customers: { first: number[]; repeat: number[] } | null;
}

export interface GrowthProduct {
  key: string;
  name: string;
  /** Kaynak id → [hafta sırası, adet] (satış olmayan haftalar yazılmaz). */
  qty: Record<string, [number, number][]>;
}

export interface KomutaGrowth {
  /** Hafta başlangıçları (ms), eskiden yeniye; son hafta dün gece biter. */
  weeks: number[];
  sources: GrowthSource[];
  products: GrowthProduct[];
}

interface Acc {
  platform: GrowthSource["platform"];
  name: string;
  color: string | null;
  orders: number[];
  revenue: number[];
  first: number; // ilk sipariş
  revenueFrom: number; // ödenen tutarın kayıtlı olduğu ilk sipariş
  slots: number[][];
  visits: { ms: number; customer: string }[];
}

export async function getKomutaGrowth(): Promise<KomutaGrowth> {
  const end = istanbulDayStart().getTime();
  const start = end - WEEKS * WEEK_MS;
  const range = { $gte: new Date(start), $lt: new Date(end) };
  await connectDB();

  type OwnRow = {
    createdAt: Date;
    total?: number;
    customer?: { phone?: string };
    items?: { product?: { name?: string }; quantity?: number }[];
  };
  type TyRow = {
    packageCreationDate: Date;
    supplierId?: number;
    storeId?: number;
    netTotal?: number;
    customerId?: number;
    lines?: { name?: string; quantity?: number }[];
  };

  const [accounts, own, ty, ys] = await Promise.all([
    getAllTrendyolAccounts(),
    OrderModel.find({ status: { $ne: "cancelled" }, createdAt: range })
      .select({ createdAt: 1, total: 1, "customer.phone": 1, "items.product.name": 1, "items.quantity": 1 })
      .lean() as unknown as Promise<OwnRow[]>,
    TrendyolOrderModel.find({
      packageCreationDate: range,
      packageStatus: { $nin: ["Cancelled", "UnSupplied"] },
    })
      .select({ packageCreationDate: 1, supplierId: 1, storeId: 1, netTotal: 1, customerId: 1, "lines.name": 1, "lines.quantity": 1 })
      .lean() as unknown as Promise<TyRow[]>,
    YemeksepetiOrderModel.find({
      placedAt: range,
      status: { $not: YS_CANCEL },
      liveState: { $not: YS_CANCEL },
    })
      .select({ ...YS_MONEY_FIELDS, orderId: 1, placedAt: 1, customerId: 1, lines: 1, liveLines: 1 })
      .lean() as unknown as Promise<(YsPeriodDoc & { customerId?: string })[]>,
  ]);

  const sources = new Map<string, Acc>();
  const source = (id: string, platform: Acc["platform"], name: string, color: string | null = null) => {
    let s = sources.get(id);
    if (!s) {
      const zeros = () => new Array<number>(WEEKS).fill(0);
      s = {
        platform,
        name,
        color,
        orders: zeros(),
        revenue: zeros(),
        first: Infinity,
        revenueFrom: Infinity,
        slots: Array.from({ length: DETAIL_WEEKS }, () => new Array<number>(168).fill(0)),
        visits: [],
      };
      sources.set(id, s);
    }
    return s;
  };

  const products = new Map<
    string,
    { names: Map<string, { qty: number; own: boolean }>; qty: Map<string, Map<number, number>>; total: number }
  >();

  const add = (
    id: string,
    ms: number,
    paid: number | null,
    customer: string | number | undefined,
    lines: { name?: string | null; qty: number }[],
  ) => {
    const s = sources.get(id)!;
    const w = Math.floor((ms - start) / WEEK_MS);
    s.orders[w]++;
    s.first = Math.min(s.first, ms);
    if (customer) s.visits.push({ ms, customer: String(customer) });
    const detail = s.slots[w - (WEEKS - DETAIL_WEEKS)];
    if (detail) {
      const ist = new Date(ms + ISTANBUL_OFFSET_MS);
      detail[ist.getUTCDay() * 24 + ist.getUTCHours()]++;
    }
    if (paid !== null) {
      s.revenue[w] += paid;
      s.revenueFrom = Math.min(s.revenueFrom, ms);
    }
    for (const l of lines) {
      const key = l.name && l.qty > 0 ? productKey(l.name) : "";
      if (!key || !l.name) continue;
      let p = products.get(key);
      if (!p) products.set(key, (p = { names: new Map(), qty: new Map(), total: 0 }));
      const n = p.names.get(l.name) ?? { qty: 0, own: false };
      n.qty += l.qty;
      n.own ||= id === "own";
      p.names.set(l.name, n);
      const byWeek = p.qty.get(id) ?? new Map<number, number>();
      byWeek.set(w, (byWeek.get(w) ?? 0) + l.qty);
      p.qty.set(id, byWeek);
      p.total += l.qty;
    }
  };

  source("own", "own", "Kendi");
  for (const o of own) {
    add(
      "own",
      new Date(o.createdAt).getTime(),
      o.total ?? 0,
      o.customer?.phone,
      (o.items ?? []).map((i) => ({ name: i.product?.name, qty: i.quantity ?? 0 })),
    );
  }

  for (const a of accounts) source(`ty:${a.supplierId}`, "trendyol", a.name, a.color);
  for (const o of ty) {
    // Eski kayıtlarda satıcı yok → mağazadan, o da yoksa ilk hesaptan çözülür.
    const supplier =
      o.supplierId?.toString() ??
      accounts.find((a) => o.storeId !== undefined && a.storeIds.includes(o.storeId))?.supplierId ??
      accounts[0]?.supplierId ??
      "0";
    const id = `ty:${supplier}`;
    source(id, "trendyol", "Trendyol");
    add(
      id,
      new Date(o.packageCreationDate).getTime(),
      o.netTotal ? o.netTotal : null, // 26 Ağu 2026 öncesinde ödenen tutar kayıtlı değil
      o.customerId,
      (o.lines ?? []).map((l) => ({ name: l.name, qty: l.quantity ?? 1 })),
    );
  }

  source("yemeksepeti", "yemeksepeti", "Yemeksepeti");
  for (const o of ys) {
    if (o.placedAt) add("yemeksepeti", new Date(o.placedAt).getTime(), ysMoney(o).paid, o.customerId, ysLines(o));
  }

  // İlk kayıttan önceki haftalar "0 sipariş" değil "kayıt yok"tur; ilk hafta da
  // yarım kalmış olabilir → tam olan ilk haftadan başlat. Pencerenin ilk günü
  // zaten kayıt varsa ilk hafta tamdır.
  const known = (values: number[], from: number): WeekValues =>
    values.map((v, w) => {
      const weekStart = start + w * WEEK_MS;
      return weekStart + DAY_MS > from ? Math.round(v) : null;
    });

  // İlk kez mi, tekrar mı? Kaynağın kayıtlı geçmişine göre.
  const customers = (s: Acc): GrowthSource["customers"] => {
    if (end - s.first < CUSTOMER_HISTORY_MS) return null;
    const first = new Array<number>(DETAIL_WEEKS).fill(0);
    const repeat = new Array<number>(DETAIL_WEEKS).fill(0);
    const seen = new Set<string>();
    for (const v of s.visits.sort((a, b) => a.ms - b.ms)) {
      const w = Math.floor((v.ms - start) / WEEK_MS) - (WEEKS - DETAIL_WEEKS);
      if (w >= 0) (seen.has(v.customer) ? repeat : first)[w]++;
      seen.add(v.customer);
    }
    return { first, repeat };
  };

  return {
    weeks: Array.from({ length: WEEKS }, (_, w) => start + w * WEEK_MS),
    sources: [...sources.entries()]
      .filter(([, s]) => s.first !== Infinity)
      .map(([id, s]) => ({
        id,
        platform: s.platform,
        name: s.name,
        color: s.color,
        orders: known(s.orders, s.first),
        revenue: known(s.revenue, s.revenueFrom),
        slots: s.slots,
        customers: customers(s),
      })),
    products: [...products.entries()]
      .filter(([, p]) => p.total >= MIN_PRODUCT_QTY)
      .sort((a, b) => b[1].total - a[1].total)
      .map(([key, p]) => ({
        key,
        // Görünen ad: kendi menüdeki yazım; yoksa en çok satan yazım.
        name: [...p.names.entries()].sort(
          (x, y) => Number(y[1].own) - Number(x[1].own) || y[1].qty - x[1].qty,
        )[0][0],
        qty: Object.fromEntries(
          [...p.qty.entries()].map(([id, m]) => [id, [...m.entries()].sort((a, b) => a[0] - b[0])]),
        ),
      })),
  };
}
