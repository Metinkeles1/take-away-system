import { STREET_TYPES } from "@/lib/customers/streetKey";

// Sipariş ekranındaki adres araması — saf fonksiyonlar.
//
//   "nisa sk" → "Nisa Sokak", "Nisa Sokağı", "Nisa Sk." hepsini bulur;
//   tam kelime uyumu, kelime başı ve kelime içi uyumun önünde sıralanır.

// Karakter karakter sadeleştirme: uzunluk korunur → vurgu indeksleri metne oturur.
const FOLD: Record<string, string> = {
  ş: "s", ı: "i", ğ: "g", ü: "u", ö: "o", ç: "c", â: "a", î: "i", û: "u",
};

export function foldText(text: string): string {
  let out = "";
  for (const ch of text) {
    const lower = ch.toLocaleLowerCase("tr-TR");
    const c = lower.length === 1 ? lower : lower.charAt(0);
    out += FOLD[c] ?? (/[\p{L}\p{N}]/u.test(c) ? c : " ");
  }
  return out;
}

// Bazı cihazlar "ş"yi iki parça (s + çengel) yollar; NFC tek harfe birleştirir.
export function searchWords(text: string): string[] {
  return foldText(text.normalize("NFC")).split(/\s+/).filter(Boolean);
}

// Aynı anlama gelen yazımlar: sk = sok = sokak = sokağı.
const KINDS: Record<string, string> = {
  ...STREET_TYPES,
  mh: "mahalle", mah: "mahalle", mahalle: "mahalle", mahallesi: "mahalle",
  ap: "apartman", apt: "apartman", apartman: "apartman", apartmani: "apartman",
  st: "site", sit: "site", site: "site", sitesi: "site",
};
const kindOf = (w: string): string | undefined =>
  Object.hasOwn(KINDS, w) ? KINDS[w] : undefined;
const SPELLINGS = new Map<string, string[]>();
for (const [word, kind] of Object.entries(KINDS)) {
  SPELLINGS.set(kind, [...(SPELLINGS.get(kind) ?? []), word]);
}

// 3 = aynı kelime, 2 = kelimenin başı, 1 = kelimenin içi, 0 = uymuyor.
function wordScore(q: string, word: string): number {
  if (q === word) return 3;
  const kind = kindOf(word);
  if (kind) {
    if (kindOf(q) === kind) return 3;
    // Yazmaya devam ediyor: "soka" → kayıttaki "Sk."
    if (q.length >= 2 && SPELLINGS.get(kind)?.some((s) => s.startsWith(q))) return 2;
  }
  if (word.startsWith(q)) return 2;
  return q.length >= 3 && word.includes(q) ? 1 : 0;
}

// Adresin sorguya uyumu; 0 = eşleşmiyor. Her kelime bulunmalı; yalnız "sk",
// "mah" gibi tür kelimeleri kayıtta yazılmamış olabilir (eşleşir ama geride kalır).
export function matchScore(words: string[], query: string[]): number {
  if (query.length === 0) return 0;
  const hasName = query.some((q) => !kindOf(q));
  let total = 0;
  let prev = -2;
  for (const q of query) {
    let best = 0;
    let at = -2;
    words.forEach((w, i) => {
      const s = wordScore(q, w);
      // Eşitlikte bir önceki kelimenin hemen ardındaki tercih edilir.
      if (s > best || (s > 0 && s === best && i === prev + 1)) {
        best = s;
        at = i;
      }
    });
    if (best > 0) {
      total += best + (at === prev + 1 ? 1 : 0);
      prev = at;
    } else if (kindOf(q) && hasName) {
      prev = -2;
    } else if (q.length >= 4 && words.join("").includes(q)) {
      total += 1; // "yunusemre" → "Yunus Emre"
      prev = -2;
    } else {
      return 0;
    }
  }
  return total;
}

// Metinde vurgulanacak [başlangıç, bitiş) aralıkları (metin NFC olmalı).
export function matchRanges(text: string, query: string[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const m of foldText(text).matchAll(/\S+/g)) {
    const word = m[0];
    for (const q of query) {
      if (q.length < 2 || wordScore(q, word) === 0) continue;
      const at = word.indexOf(q);
      const sameKind = kindOf(q) !== undefined && kindOf(q) === kindOf(word);
      if (sameKind || at === -1) ranges.push([m.index, m.index + word.length]);
      else ranges.push([m.index + at, m.index + at + q.length]);
    }
  }
  return ranges;
}
