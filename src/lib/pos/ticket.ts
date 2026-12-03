// Salon POS fişinin düzeni (paket istasyon fişiyle aynı dil: büyük, fiyatsız).
// Yalnız ReceiptLine biçimine dayanır (kasa programının anladığı satır dili).

import type { ReceiptLine } from "@/lib/printAgent/receipt";
import type { PosTicket, PosTicketItem, PosTicketKind, PosTicketRequest } from "./contract";

export const POS_BANNER: Record<PosTicketKind, string> = {
  siparis: "YENİ SİPARİŞ",
  ek: "EK SİPARİŞ",
  iptal: "İPTAL - YAPMAYIN",
  degisiklik: "DEĞİŞİKLİK",
};

const clock = (d: Date) =>
  d.toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });

function itemLines(it: PosTicketItem, s: 2 | 3): ReceiptLine[] {
  const out: ReceiptLine[] = [{ k: "t", x: `${it.adet} x ${it.ad}`, s, b: true }];
  for (const n of it.notlar) out.push({ k: "t", x: `   • ${n}`, s: 2, b: true });
  if (it.kaynak) out.push({ k: "t", x: `   (${it.kaynak} masasından)`, s: 1 });
  return out;
}

export function buildPosTicket(
  stationName: string,
  req: PosTicketRequest,
  t: PosTicket,
  others: { name: string; items: PosTicketItem[] }[],
): ReceiptLine[] {
  const out: ReceiptLine[] = [
    { k: "t", x: stationName.toLocaleUpperCase("tr"), s: 4, b: true, a: "c" },
    { k: "t", x: req.kaynak, s: 1, b: true, a: "c" },
    { k: "hr" },
    { k: "t", x: POS_BANNER[t.tur], s: 2, b: true, a: "c", box: true },
    { k: "hr" },
    { k: "r", l: req.masa, r: clock(new Date(req.zaman)), s: 2, b: true },
    { k: "hr" },
  ];
  if (t.tur === "degisiklik") {
    out.push({ k: "t", x: "ESKİ:", s: 1, b: true });
    for (const it of t.kalemler) out.push(...itemLines(it, 2));
    out.push({ k: "hr" });
    out.push({ k: "t", x: "YENİ:", s: 1, b: true });
    for (const it of t.yeni ?? []) out.push(...itemLines(it, 3));
  } else {
    for (const it of t.kalemler) out.push(...itemLines(it, 3));
  }
  out.push({ k: "hr" });
  // Diğer istasyonların ürünleri küçük yazıyla: bilgi için, usta hazırlamaz.
  for (const o of others) {
    out.push({ k: "t", x: `Birlikte çıkacak (${o.name}):`, s: 1, b: true });
    for (const it of o.items) out.push({ k: "t", x: `  ${it.adet} x ${it.ad}`, s: 1 });
  }
  if (others.length) out.push({ k: "hr" });
  out.push({ k: "sp" });
  return out;
}
