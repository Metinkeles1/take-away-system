// Salon POS (konak-kebap-pos) ↔ bu panel arasındaki SÖZLEŞME.
//
// İki tarafın konuştuğu veri şekli yalnız burada. Bağımsız dosya: hiçbir proje
// içi modüle dayanmaz → sistemler ayrılırsa bu dosya olduğu gibi POS'a taşınır
// ve POS kendi yazıcısını aynı sözleşmeyle sürer.

// ─── GET /api/pos/istasyonlar cevabı ─────────────────────────────────────────

export interface PosStation {
  id: string;
  ad: string;
  kategoriler: string[];
  urunler: string[]; // tek tek atanmış ürün id'leri (kategoriden önce gelir)
}

// ─── POST /api/pos/fis gövdesi ───────────────────────────────────────────────

export type PosTicketKind = "siparis" | "ek" | "iptal" | "degisiklik";

export interface PosTicketItem {
  adet: number;
  ad: string; // "Lahmacun"
  porsiyon?: string; // "1,5 Porsiyon" · "Yarım" — adın altına ayrı satır (eski POS adın içinde yollar)
  notlar: string[]; // "Acılı", "Soğansız" …
  kaynak?: string; // birleştirilen masadan geldiyse o masanın adı
}

export interface PosTicket {
  istasyonId: string;
  tur: PosTicketKind;
  kalemler: PosTicketItem[]; // değişiklikte: ESKİ hali
  yeni?: PosTicketItem[]; // yalnız değişiklikte: YENİ hali
}

// Masanın fiş BASMAYAN istasyonlarda (Izgara…) hâlâ hazırlanan ürünleri.
// Sipariş fişinin altına "IZGARAYI BEKLE" kutusuyla basılır: lahmacun kebabı bekler.
export interface PosTogetherGroup {
  ad: string; // "Izgara"
  kalemler: PosTicketItem[];
}

export interface PosTicketRequest {
  // Tekrar gelen istek (internet takıldı, POS yeniden denedi) ikinci kez basılmasın.
  anahtar: string;
  kaynak: string; // "SALON" · "GEL-AL"
  masa: string; // "Masa İÇ4" · "Gel-Al Ahmet"
  zaman: string; // ISO
  fisler: PosTicket[];
  birlikte?: PosTogetherGroup[]; // eski POS göndermez
}

// ─── POST /api/pos/fis cevabı ────────────────────────────────────────────────

export interface PosQueueResult {
  basilan: { istasyonId: string; ad: string; adet: number }[];
  atlanan: string[]; // istasyon yok / bilgisayar seçilmemiş → basılmadı
}

// ─── Gövde doğrulama ─────────────────────────────────────────────────────────

const KINDS: PosTicketKind[] = ["siparis", "ek", "iptal", "degisiklik"];
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function parseItem(v: unknown): PosTicketItem | null {
  const o = v as Record<string, unknown> | null;
  const adet = Number(o?.adet);
  const ad = str(o?.ad, 120);
  if (!ad || !Number.isFinite(adet) || adet <= 0 || adet > 999) return null;
  const notlar = Array.isArray(o?.notlar) ? o.notlar.map((n) => str(n, 120)).filter(Boolean).slice(0, 20) : [];
  const kaynak = str(o?.kaynak, 40) || undefined;
  const porsiyon = str(o?.porsiyon, 30) || undefined;
  return { adet, ad, notlar, kaynak, ...(porsiyon ? { porsiyon } : {}) };
}

function parseItems(v: unknown): PosTicketItem[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > 200) return null;
  const items = v.map(parseItem);
  return items.every(Boolean) ? (items as PosTicketItem[]) : null;
}

export function parsePosTicketRequest(v: unknown): PosTicketRequest | null {
  const o = v as Record<string, unknown> | null;
  const anahtar = str(o?.anahtar, 200);
  const masa = str(o?.masa, 60);
  const kaynak = str(o?.kaynak, 30) || "SALON";
  const zaman = new Date(str(o?.zaman, 40));
  const raw = o?.fisler;
  if (!anahtar || !masa || Number.isNaN(zaman.getTime()) || !Array.isArray(raw)) return null;
  if (raw.length === 0 || raw.length > 20) return null;
  const fisler: PosTicket[] = [];
  for (const f of raw as Record<string, unknown>[]) {
    const istasyonId = str(f?.istasyonId, 60);
    const tur = f?.tur as PosTicketKind;
    const kalemler = parseItems(f?.kalemler);
    if (!istasyonId || !KINDS.includes(tur) || !kalemler) return null;
    const yeni = tur === "degisiklik" ? parseItems(f?.yeni) : undefined;
    if (yeni === null) return null;
    fisler.push({ istasyonId, tur, kalemler, ...(yeni ? { yeni } : {}) });
  }
  // Bilgi amaçlı: bozuk grup tüm fişi düşürmez, yalnız atlanır.
  const birlikte: PosTogetherGroup[] = [];
  if (Array.isArray(o?.birlikte)) {
    for (const g of (o.birlikte as Record<string, unknown>[]).slice(0, 10)) {
      const ad = str(g?.ad, 60);
      const kalemler = parseItems(g?.kalemler);
      if (ad && kalemler) birlikte.push({ ad, kalemler });
    }
  }
  return {
    anahtar,
    kaynak,
    masa,
    zaman: zaman.toISOString(),
    fisler,
    ...(birlikte.length ? { birlikte } : {}),
  };
}
