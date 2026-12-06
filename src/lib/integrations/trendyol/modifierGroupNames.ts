import "server-only";

// Trendyol paketinde seçimler yalnız modifierGroupId taşır; grubun adı
// ("Pide Seçimi", "Tatlı"…) menüde. Fiş basılırken mağaza menüsü okunur ve
// bellekte tutulur. Paket bilinmeyen bir grup getirirse (menü değişmiş) en
// fazla 5 dakikada bir yeniden okunur. Okunamazsa fiş etiketsiz basılır.

import { listTrendyolMenuProducts } from "./client";

const TTL_MS = 6 * 60 * 60_000;
const RETRY_MS = 5 * 60_000;

const cache = new Map<string, { at: number; names: Map<number, string> }>();

export async function trendyolGroupNames(
  storeId: string | number,
  neededIds: number[],
): Promise<(id: number) => string | undefined> {
  const key = String(storeId);
  const hit = cache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  const missing = neededIds.some((id) => !hit?.names.has(id));
  if (!hit || age > TTL_MS || (missing && age > RETRY_MS)) {
    try {
      const r = await listTrendyolMenuProducts({ storeId });
      if (r.ok) {
        const names = new Map<number, string>();
        for (const g of r.data.modifierGroups ?? []) if (g?.id && g.name) names.set(g.id, g.name);
        cache.set(key, { at: Date.now(), names });
      } else if (hit) {
        hit.at = Date.now(); // hata: eskisiyle devam, hemen tekrar deneme
      } else {
        cache.set(key, { at: Date.now(), names: new Map() });
      }
    } catch (err) {
      console.warn("[trendyol group names]", key, err);
      cache.set(key, { at: Date.now(), names: hit?.names ?? new Map() });
    }
  }
  const names = cache.get(key)?.names;
  return (id) => names?.get(id);
}

// Paketteki tüm grup id'leri (iç içe seçimler dahil).
export function packageGroupIds(lines: { modifierProducts?: { modifierGroupId?: number; modifierProducts?: unknown[] }[] }[]): number[] {
  const ids = new Set<number>();
  const walk = (ms?: { modifierGroupId?: number; modifierProducts?: unknown[] }[]) => {
    for (const m of ms ?? []) {
      if (m.modifierGroupId != null) ids.add(m.modifierGroupId);
      walk(m.modifierProducts as typeof ms);
    }
  };
  for (const l of lines) walk(l.modifierProducts);
  return [...ids];
}
