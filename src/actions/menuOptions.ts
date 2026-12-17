"use server";

import { connectDB } from "@/lib/mongodb";
import SettingModel from "@/models/Setting";
import type { CategoryOptions, ItemOptionGroup, ProductCategory } from "@/types";
import { DEFAULT_CATEGORY_OPTIONS, normalizeOptionLabel } from "@/lib/orders/itemOptions";
import { getMenuCategories } from "./menuCategories";

// Kategori seçenekleri tek ayar dokümanında tutulur: { [kategori]: gruplar }.
// Kayıt yoksa (ilk kurulum) koddaki varsayılan liste döner; ilk kayıtta yazılır.
const CATEGORY_OPTIONS_KEY = "categoryOptions";

export async function getCategoryOptions(): Promise<CategoryOptions> {
  await connectDB();
  const doc = await SettingModel.findOne({ key: CATEGORY_OPTIONS_KEY }).select("value").lean();
  const saved = (doc as { value?: CategoryOptions } | null)?.value ?? {};
  // Kayıtta olmayan kategori varsayılanı alır (yeni kategori eklenirse de çalışsın)
  return { ...DEFAULT_CATEGORY_OPTIONS, ...saved };
}

// Gelen grupları temizler: boş adlı seçenek/grup atılır, fiyat tam TL ve ≥ 0.
// Seçim siparişe ad olarak yazıldığı için kategori içinde aynı ad iki kez olamaz.
function sanitize(groups: ItemOptionGroup[]): ItemOptionGroup[] {
  const seen = new Set<string>();
  const clean: ItemOptionGroup[] = [];
  for (const g of groups) {
    const options = [];
    for (const o of g.options) {
      const label = o.label.trim();
      if (!label) continue;
      const k = label.toLocaleLowerCase("tr-TR");
      if (seen.has(k)) throw new Error(`"${label}" seçeneği iki kez yazılmış`);
      seen.add(k);
      const price = Math.max(0, Math.round(Number(o.price) || 0));
      options.push({ id: String(o.id), label, price });
    }
    if (options.length === 0) continue;
    clean.push({
      id: String(g.id),
      name: g.name.trim() || "İstekler",
      mode: g.mode === "single" ? "single" : "multi",
      options,
    });
  }
  return clean;
}

// Sepette elle yazılan isteği kategorinin "İstekler" grubuna kalıcı çip olarak
// ekler (grup yoksa açılır). Aynı ad zaten varsa dokunmaz. Güncel grupları döner.
export async function addCategoryOption(
  category: ProductCategory,
  label: string,
): Promise<ItemOptionGroup[]> {
  const clean = normalizeOptionLabel(label);
  if (!clean) throw new Error("Boş istek kaydedilemez");
  const current = (await getCategoryOptions())[category] ?? [];
  const k = clean.toLocaleLowerCase("tr-TR");
  if (current.some((g) => g.options.some((o) => o.label.toLocaleLowerCase("tr-TR") === k))) {
    return current;
  }
  const option = { id: Math.random().toString(36).slice(2, 10), label: clean, price: 0 };
  const idx = current.findIndex((g) => g.mode === "multi" && g.name === "İstekler");
  const next =
    idx >= 0
      ? current.map((g, i) => (i === idx ? { ...g, options: [...g.options, option] } : g))
      : [
          ...current,
          // Rastgele id: adı değiştirilmiş eski "İstekler" grubunun id'siyle çakışmasın
          { id: Math.random().toString(36).slice(2, 10), name: "İstekler", mode: "multi" as const, options: [option] },
        ];
  return saveCategoryOptions(category, next);
}

export async function saveCategoryOptions(
  category: ProductCategory,
  groups: ItemOptionGroup[],
): Promise<ItemOptionGroup[]> {
  const categories = await getMenuCategories();
  if (!categories.some((c) => c.value === category)) throw new Error("Geçersiz kategori");
  const clean = sanitize(groups);
  await connectDB();
  await SettingModel.updateOne(
    { key: CATEGORY_OPTIONS_KEY },
    { $set: { [`value.${category}`]: clean } },
    { upsert: true },
  );
  return clean;
}
