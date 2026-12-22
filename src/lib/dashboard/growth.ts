// Komuta › Gelişim hesapları (istemci + test ortak, saf fonksiyonlar).
//
// Bütün veri 7 günlük TAM haftalar halinde gelir (son hafta dün gece biter;
// bugün dahil değil) → yarım gün/yarım hafta düşüş gibi görünmez.

import { productKey } from "@/lib/performanceNames";

/** Haftalık değerler, eskiden yeniye. null = o hafta için kayıt yok (0 satış değil). */
export type WeekValues = (number | null)[];

export interface GrowthTrend {
  /** Haftalık ortalama: son dönem ve ondan önceki eşit dönem. */
  now: number;
  before: number;
  /** % değişim; önceki dönem 0 ise null (yeni başlamış). */
  pct: number | null;
  /** Kaç hafta kaç haftayla kıyaslandı (normalde 4; yeni başlayan kanalda 2). */
  span: 4 | 2;
}

// Son 4 hafta ↔ önceki 4 hafta. Geçmişi 8 haftadan kısa olan (yeni açılan
// işletme/kanal) son 2 ↔ önceki 2 haftayla ölçülür; o da yoksa kıyas yapılmaz.
export function growthTrend(values: WeekValues): GrowthTrend | null {
  let known = 0;
  while (known < values.length && values[values.length - 1 - known] !== null) known++;
  const span = known >= 8 ? 4 : known >= 4 ? 2 : null;
  if (!span) return null;
  const n = values.length;
  const avg = (from: number, to: number) =>
    values.slice(from, to).reduce<number>((s, v) => s + (v ?? 0), 0) / span;
  const now = avg(n - span, n);
  const before = avg(n - 2 * span, n - span);
  return { now, before, pct: before > 0 ? ((now - before) / before) * 100 : null, span };
}

/**
 * 4 haftalık ortalamanın gizlediği taze düşüş/yükseliş: son iki haftadır hep aynı
 * yönde ve son hafta, ondan önceki 8 haftanın ortalamasından en az %15 uzakta.
 */
export function recentTurn(values: WeekValues): "down" | "up" | null {
  const last = values.slice(-9);
  if (last.length < 9 || last.some((v) => v === null)) return null;
  const v = last as number[];
  const base = v.slice(0, 8).reduce((s, x) => s + x, 0) / 8;
  if (v[8] < v[7] && v[7] < v[6] && v[8] <= base * 0.85) return "down";
  if (v[8] > v[7] && v[7] > v[6] && v[8] >= base * 1.15) return "up";
  return null;
}

/** Gün/saat/müşteri dökümü tutulan son hafta sayısı ("Neden?" sekmesi). */
export const DETAIL_WEEKS = 6;

/**
 * "Neden?" kıyası: son 2 hafta ↔ ondan önceki en çok 4 hafta. 4↔4 kıyas taze
 * düşüşü yutuyor; tek hafta ise tesadüfe çok açık.
 */
export function shiftOf(values: WeekValues): { now: number; before: number; pct: number | null; weeks: number } | null {
  const last = values.slice(-DETAIL_WEEKS);
  const recent = last.slice(-2);
  const past = last.slice(0, -2).filter((v): v is number => v !== null);
  if (recent.length < 2 || recent.includes(null) || past.length < 2) return null;
  const now = recent.reduce<number>((s, v) => s + (v ?? 0), 0) / 2;
  const before = past.reduce((s, v) => s + v, 0) / past.length;
  return { now, before, pct: before > 0 ? ((now - before) / before) * 100 : null, weeks: past.length };
}

/** Birden çok kaynağı toplar; hafta ancak hiçbir kaynakta kayıt yoksa null kalır. */
export function sumWeeks(list: WeekValues[]): WeekValues {
  if (list.length === 0) return [];
  return list[0].map((_, i) => {
    const known = list.map((v) => v[i]).filter((v): v is number => v !== null);
    return known.length ? known.reduce((s, v) => s + v, 0) : null;
  });
}

/** Sondan başlayarak `size` haftalık gruplar; eksik haftalı grup null olur. */
export function groupWeeks(values: WeekValues, size: number): WeekValues {
  if (size === 1) return values;
  const out: WeekValues = [];
  for (let end = values.length; end - size >= 0; end -= size) {
    const part = values.slice(end - size, end);
    out.unshift(part.some((v) => v === null) ? null : part.reduce<number>((s, v) => s + (v ?? 0), 0));
  }
  return out;
}

const lower = (s: string) => s.toLocaleLowerCase("tr-TR");
// Menü/paket ürünü mü ("10'lu Lahmacun Menü", "5 Adet Lahmacun + içecek")?
// "Kaşarlı Lahmacun" gibi ayrı çeşitler buna girmez.
const PACK = /men[uü]|adet|paket|\+|\d\s*['’]?\s*l[ıiuü](\s|$)/;

/**
 * `packName` ürünü `name` ürününü içeren bir menü/paketse içindeki adet
 * ("10'lu Lahmacun Menü" → 10, sayı yazmıyorsa 1); değilse 0.
 */
export function piecesInPack(name: string, packName: string): number {
  const pack = lower(packName);
  if (!PACK.test(pack)) return 0;
  const words = new Set(productKey(packName).split(" "));
  if (!productKey(name).split(" ").every((w) => words.has(w))) return 0;
  const esc = lower(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(\\d+)\\s*(?:adet|['’]?\\s*l[ıiuü])\\s+${esc}`).exec(pack);
  return m ? Number(m[1]) : 1;
}
