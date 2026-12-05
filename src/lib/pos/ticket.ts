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

// Punto ölçeği (80 mm rulo, 72 mm baskı alanı). Sıralama punto büyüklüğüyle
// değil kalınlık + boşlukla kurulur: göze batan iri yazı yok.
const PT = {
  ust: 9, // "FIRIN · SALON"
  masa: 17, // "MASA 4      12:34"
  bant: 11, // YENİ SİPARİŞ / İPTAL
  urun: 15, // "3 x Lahmacun" (kalın)
  not: 12, // "Acılı" (normal) · "1,5 PORSİYON" (kalın)
  etiket: 10, // "ESKİ:" / "YENİ:" / birleştirilen masa
  bekle: 11, // "IZGARAYI BEKLE" kutusu + ürünleri
} as const;

const tr = (x: string) => x.toLocaleUpperCase("tr");

const clock = (d: Date) =>
  d.toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });

// Türkçe belirtme hâli (büyük harf): IZGARA → IZGARAYI, OCAK → OCAĞI, FIRIN → FIRINI.
export function belirtme(ad: string): string {
  const u = tr(ad.trim());
  const sesli = [...u].reverse().find((c) => "AEIİOÖUÜ".includes(c));
  if (!sesli) return u;
  const ek = "AI".includes(sesli) ? "I" : "Eİ".includes(sesli) ? "İ" : "OU".includes(sesli) ? "U" : "Ü";
  const son = u[u.length - 1];
  if ("AEIİOÖUÜ".includes(son)) return `${u}Y${ek}`;
  const yumusak: Record<string, string> = { P: "B", Ç: "C", T: "D", K: "Ğ" };
  const cokHeceli = [...u].filter((c) => "AEIİOÖUÜ".includes(c)).length > 1;
  return `${cokHeceli && yumusak[son] ? u.slice(0, -1) + yumusak[son] : u}${ek}`;
}

// Ürün bloğu: ad kalın; altında içeride porsiyon (kalın, BÜYÜK HARF — yanlış
// porsiyon pişmesin) ve notlar (sakin, normal yazı). Porsiyon ada eklenmez →
// ad kenardan taşmaz.
const GIRINTI = "     ";
function itemLines(it: PosTicketItem): ReceiptLine[] {
  const out: ReceiptLine[] = [{ k: "t", x: `${it.adet} x ${it.ad}`, pt: PT.urun, b: true }];
  if (it.porsiyon) out.push({ k: "t", x: GIRINTI + tr(it.porsiyon), pt: PT.not, b: true });
  for (const n of it.notlar) out.push({ k: "t", x: GIRINTI + n, pt: PT.not });
  if (it.kaynak) out.push({ k: "t", x: `${GIRINTI}(${it.kaynak} masasından)`, pt: PT.etiket });
  return out;
}

// Ürünler arası çizgi değil boşluk: bölümleri yalnız çizgiler ayırır.
function itemList(items: PosTicketItem[]): ReceiptLine[] {
  const out: ReceiptLine[] = [];
  items.forEach((it, i) => {
    if (i) out.push({ k: "sp", h: 8 });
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
    { k: "t", x: `${tr(stationName)} · ${req.kaynak}`, pt: PT.ust, a: "c" },
    { k: "r", l: tr(req.masa), r: clock(new Date(req.zaman)), pt: PT.masa, b: true },
    { k: "hr", solid: true },
    // İptal göze çarpmalı: yalnız o kutulu.
    { k: "t", x: POS_BANNER[t.tur], pt: PT.bant, b: true, a: "c", ...(t.tur === "iptal" ? { box: true } : {}) },
    { k: "hr", solid: true },
    { k: "sp", h: 4 },
  ];
  if (t.tur === "degisiklik") {
    out.push({ k: "t", x: "ESKİ:", pt: PT.etiket, b: true });
    out.push(...itemList(t.kalemler));
    out.push({ k: "sp", h: 6 }, { k: "hr" });
    out.push({ k: "t", x: "YENİ:", pt: PT.etiket, b: true });
    out.push(...itemList(t.yeni ?? []));
  } else {
    out.push(...itemList(t.kalemler));
  }

  // Bekleyeceği istasyon(lar): usta hazırlamaz, onlarla birlikte çıkarır.
  if (others.length) {
    const adlar = others.map((o) => tr(o.name));
    adlar[adlar.length - 1] = belirtme(adlar[adlar.length - 1]);
    out.push({ k: "sp", h: 6 }, { k: "hr" });
    out.push({ k: "t", x: `${adlar.join(" + ")} BEKLE`, pt: PT.bekle, b: true, a: "c", box: true });
    const urunler = others.flatMap((o) =>
      o.items.map((it) => `${it.adet} x ${it.ad}${it.porsiyon ? ` (${it.porsiyon})` : ""}`),
    );
    out.push({ k: "t", x: urunler.join("  ·  "), pt: PT.bekle, a: "c" });
  }
  out.push({ k: "sp", h: 10 });
  return out;
}
