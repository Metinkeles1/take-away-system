// Salon POS fişinin düzeni. Yalnız ReceiptLine biçimine dayanır (kasa
// programının anladığı satır dili; pt = tam punto, eski program s'ye düşer).
//
// Usta fişi tezgâhtan, biraz uzaktan okur → önem sırası boyuta yansır:
//   masa + saat (en büyük) → ürün → porsiyon/notlar → bekleyeceği istasyon.
// İstasyon adı küçük: usta zaten kendi istasyonunun başında.

import type { ReceiptLine } from "@/lib/printAgent/receipt";
import type { PosTicket, PosTicketItem, PosTicketKind, PosTicketRequest } from "./contract";

export const POS_BANNER: Record<PosTicketKind, string> = {
  siparis: "YENİ SİPARİŞ",
  ek: "EK SİPARİŞ",
  iptal: "İPTAL - YAPMAYIN",
  degisiklik: "DEĞİŞİKLİK",
};

// Punto ölçeği (80 mm rulo, 72 mm baskı alanı).
const PT = {
  ust: 10, // "FIRIN · SALON"
  masa: 22, // "MASA 4      12:34"
  bant: 13, // YENİ SİPARİŞ / İPTAL kutusu
  urun: 18, // "3 x Lahmacun"
  not: 14, // "• Acılı", "• 1,5 PORSİYON"
  etiket: 11, // "ESKİ:" / "YENİ:"
  bekle: 14, // "BEKLE: IZGARA" kutusu
  bekleUrun: 13, // "2 x Adana"
} as const;

const tr = (x: string) => x.toLocaleUpperCase("tr");

const clock = (d: Date) =>
  d.toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });

// Ürün bloğu: ad büyük; altında porsiyon (BÜYÜK HARF, ilk göze çarpan), notlar,
// birleştirilen masa. Ad kenardan taşmasın diye porsiyon ada eklenmez.
function itemLines(it: PosTicketItem): ReceiptLine[] {
  const out: ReceiptLine[] = [{ k: "t", x: `${it.adet} x ${it.ad}`, pt: PT.urun, b: true }];
  if (it.porsiyon) out.push({ k: "t", x: `   • ${tr(it.porsiyon)}`, pt: PT.not, b: true });
  for (const n of it.notlar) out.push({ k: "t", x: `   • ${n}`, pt: PT.not, b: true });
  if (it.kaynak) out.push({ k: "t", x: `   (${it.kaynak} masasından)`, pt: PT.etiket });
  return out;
}

// Ürünler arası ince kesik çizgi: her ürün ayrı blok okunur.
function itemList(items: PosTicketItem[]): ReceiptLine[] {
  const out: ReceiptLine[] = [];
  items.forEach((it, i) => {
    if (i) out.push({ k: "hr" });
    out.push(...itemLines(it));
  });
  return out;
}

export function buildPosTicket(
  stationName: string,
  req: PosTicketRequest,
  t: PosTicket,
  others: { name: string; items: PosTicketItem[] }[],
): ReceiptLine[] {
  const out: ReceiptLine[] = [
    { k: "t", x: `${tr(stationName)} · ${req.kaynak}`, pt: PT.ust, b: true, a: "c" },
    { k: "r", l: tr(req.masa), r: clock(new Date(req.zaman)), pt: PT.masa, b: true },
    { k: "t", x: POS_BANNER[t.tur], pt: PT.bant, b: true, a: "c", box: true },
    { k: "sp", h: 4 },
  ];
  if (t.tur === "degisiklik") {
    out.push({ k: "t", x: "ESKİ:", pt: PT.etiket, b: true });
    out.push(...itemList(t.kalemler));
    out.push({ k: "hr", solid: true });
    out.push({ k: "t", x: "YENİ:", pt: PT.etiket, b: true });
    out.push(...itemList(t.yeni ?? []));
  } else {
    out.push(...itemList(t.kalemler));
  }

  // Bekleyeceği istasyon(lar): kutu + ürünleri ortada. Usta hazırlamaz, bekler.
  if (others.length) {
    out.push({ k: "sp", h: 4 }, { k: "hr", solid: true, w: 2 });
    out.push({ k: "t", x: `BEKLE: ${others.map((o) => tr(o.name)).join(" + ")}`, pt: PT.bekle, b: true, a: "c", box: true });
    for (const o of others) {
      if (others.length > 1) out.push({ k: "t", x: `${o.name}:`, pt: PT.etiket, b: true, a: "c" });
      for (const it of o.items) {
        const p = it.porsiyon ? ` (${it.porsiyon})` : "";
        out.push({ k: "t", x: `${it.adet} x ${it.ad}${p}`, pt: PT.bekleUrun, b: true, a: "c" });
      }
    }
  }
  out.push({ k: "sp", h: 10 });
  return out;
}
