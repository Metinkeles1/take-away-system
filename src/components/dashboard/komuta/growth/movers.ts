import { type GrowthProduct, type KomutaGrowth } from "@/actions/komutaGrowth";
import { growthTrend, sumWeeks, type GrowthTrend, type WeekValues } from "@/lib/dashboard/growth";

export const PRODUCT_THRESHOLD = 25; // Performans sekmesindeki ürün eşiğiyle aynı (%)
// Az satan ürünün 2'den 4'e çıkması "%100 artış" sayılmasın: iki dönemden büyük
// olanında en az bu kadar adet satmış olmalı. Hacmi küçük kaynakta sınır düşer.
export const MIN_QTY = 30;
const MIN_QTY_SMALL = 8;
const SMALL_SOURCE = 600; // kaynağın iki dönem toplam ürün adedi

export interface ProductRow {
  p: GrowthProduct;
  t: GrowthTrend;
  values: WeekValues;
  status: "up" | "down" | "flat";
  /** Yüzdesi güvenilecek kadar satıyor mu. */
  solid: boolean;
}

/** Ürünün bir kaynaktaki haftalık adedi; kaynağın kaydı olmayan hafta null kalır. */
export function productWeeks(data: KomutaGrowth, p: GrowthProduct, sourceId: string, times = 1): WeekValues {
  const orders = data.sources.find((s) => s.id === sourceId)?.orders ?? [];
  const out: WeekValues = orders.map((v) => (v === null ? null : 0));
  for (const [w, q] of p.qty[sourceId] ?? []) if (out[w] !== null) out[w] = (out[w] ?? 0) + q * times;
  return out;
}

/** Seçilen kaynaklarda ürünlerin trendi, çok satandan aza. */
export function productRows(data: KomutaGrowth, sourceIds: string[]): ProductRow[] {
  const all = data.products.flatMap((p) => {
    const values = sumWeeks(sourceIds.map((id) => productWeeks(data, p, id)));
    const t = growthTrend(values);
    return t && t.now + t.before > 0 ? [{ p, t, values }] : [];
  });
  const volume = all.reduce((s, r) => s + (r.t.now + r.t.before) * r.t.span, 0);
  const minQty = volume < SMALL_SOURCE ? MIN_QTY_SMALL : MIN_QTY;
  return all
    .map<ProductRow>((r) => {
      const { now, before, pct, span } = r.t;
      const solid = Math.max(now, before) * span >= minQty;
      const status = !solid
        ? "flat"
        : pct === null || pct >= PRODUCT_THRESHOLD
          ? "up"
          : pct <= -PRODUCT_THRESHOLD
            ? "down"
            : "flat";
      return { ...r, status, solid };
    })
    .sort((a, b) => b.t.now - a.t.now);
}

const change = (r: ProductRow) => r.t.now - r.t.before;
/** En çok artan/azalan — yüzdeye değil adet farkına göre. */
export const movers = (rows: ProductRow[], dir: "up" | "down") =>
  rows
    .filter((r) => r.status === dir)
    .sort((a, b) => (dir === "up" ? change(b) - change(a) : change(a) - change(b)));
