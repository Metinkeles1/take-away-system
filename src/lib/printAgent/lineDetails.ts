// Trendyol satırının fişteki okunur hali: menünün içeriği, müşterinin seçtikleri,
// çıkarttıkları. Kasa fişi ve istasyon fişi aynı metinleri kullanır.

import type { TrendyolPackageLine } from "@/lib/integrations/trendyol/client";
import { lineChoiceGroups, type ChoiceGroup } from "@/lib/integrations/trendyol/packageUtils";

export interface LineDetails {
  contents?: string; // "10 adet lahmacun, yeşillik, 2 litre kola" (yalnız menü/paket)
  choices: { text: string; label?: string; names: string[] }[];
  removed: string[];
}

const price = (n: number) => n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const low = (s: string) => s.toLocaleLowerCase("tr").trim();

// İçeriği adından belli olmayan ürünler. Tekli üründe ("Adana Kebap", "Karışık
// Pide + ayran") açıklama basılmaz → fiş uzamasın.
const isSet = (name: string) => /men[uü]|paket|adet|kilo|aile/i.test(name);

// Açıklamanın içeriği anlatan ilk cümlesi; gerisi tanıtım ("İstersen lahmacun
// ekleyebilirsin…") ve siparişte olmayan ürünü varmış gibi gösterir.
function setContents(line: TrendyolPackageLine): string | undefined {
  if (!isSet(line.name)) return undefined;
  const first = (line.description ?? "").replace(/\s+/g, " ").trim().split(/\.\s+(?=[A-ZÇĞİÖŞÜ])/)[0];
  // "5'li + 1 içecek veya 10'lu + 2 içecek": hangisi olduğunu müşterinin seçimi söyler.
  if (line.modifierProducts?.length && /\+.*\sveya\s.*\+/.test(first)) return undefined;
  return first.replace(/^\d+ kişilik:\s*/i, "").replace(/\.$/, "").trim() || undefined;
}

// "Dürüm Tercihi: Adana Dürüm" → "Dürüm: Adana Dürüm" · "Çift Lavaş: Çift Lavaş"
// → "Çift Lavaş" · "İsteğe Bağlı: Künefe" → "+ Künefe (+149,00)".
// flag: etiketi gereksiz kısa seçim ("Acısız") → hepsi tek satırda toplanır.
function choiceText(g: ChoiceGroup, withPrice: boolean): { text: string; label?: string; flag?: boolean } | null {
  const items = g.items.filter((i) => low(i.name) !== "1 porsiyon"); // standart, bilgi vermez
  if (!items.length) return null;
  const text = items.map((i) => `${i.name}${withPrice && i.price ? ` (+${price(i.price)})` : ""}`).join(" + ");
  const raw = g.label ? low(g.label) : "";
  if (/^(isteğe bağlı|ekstra)/.test(raw)) return { text: `+ ${text}` };
  const label = g.label?.replace(/\s+(seçimi|tercihi|seçiniz|seçin)\s*$/i, "").trim();
  if (!label) return { text }; // menü okunamadı: grup adı yok, her grup yine ayrı satır
  // Etiket seçimi tekrar ediyorsa yazılmaz ("Acılı/Acısız: Acısız", "Paket: Paket: 5'li").
  if (items.every((i) => raw.includes(low(i.name)))) return { text, label, flag: true };
  if (items.every((i) => low(i.name).startsWith(`${low(label)}:`))) return { text, label };
  return { text: `${label}: ${text}`, label };
}

// Satır başı işareti; ücretli ek zaten "+" ile başlar.
export const bullet = (s: string) => (s.startsWith("+ ") ? s : `• ${s}`);

export function trendyolLineDetails(
  line: TrendyolPackageLine,
  groupName: ((id: number) => string | undefined) | undefined,
  withPrice: boolean,
): LineDetails {
  const { groups, removed } = lineChoiceGroups(line, groupName);
  const all = groups.flatMap((g) => {
    const t = choiceText(g, withPrice);
    return t ? [{ ...t, names: g.items.map((i) => i.name) }] : [];
  });
  // Sıra: asıl seçimler → "Acısız · Çift Lavaş" → "+" ekler.
  const flags = all.filter((c) => c.flag);
  const extras = all.filter((c) => c.text.startsWith("+ "));
  return {
    contents: setContents(line),
    choices: [
      ...all.filter((c) => !c.flag && !extras.includes(c)),
      ...(flags.length ? [{ text: flags.map((c) => c.text).join(" · "), names: flags.flatMap((c) => c.names) }] : []),
      ...extras,
    ],
    removed,
  };
}

// "büyük karışık ızgara (kanat, adana) + 4 lahmacun + 2 litrelik içecek" →
// [{1, "büyük karışık ızgara (…)"}, {4, "lahmacun"}, {2, "litrelik içecek"}]
export function contentParts(contents: string): { qty: number; name: string }[] {
  return contents
    .split(/\s*\+\s*|,\s*(?![^(]*\))/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(countedName);
}

// "2 Lahmacun" → 2 adet "Lahmacun"
export function countedName(s: string): { qty: number; name: string } {
  const m = /^(\d+)\s+(?:adet\s+)?(.+)$/i.exec(s.trim());
  return m ? { qty: Number(m[1]), name: m[2] } : { qty: 1, name: s };
}
