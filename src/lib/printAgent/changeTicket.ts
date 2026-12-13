// Sipariş düzenlenince istasyona giden değişiklik fişi: üstte ne değişti, altta
// siparişin son hali (normal istasyon fişi). Usta ilk fişi atıp buna bakar.

import {
  buildStationTicket,
  type ReceiptLine,
  type StationTicketItem,
  type StationTicketOrder,
} from "./receipt";

export interface StationDiff {
  added: StationTicketItem[];
  removed: StationTicketItem[];
}

// Aynı ürün + porsiyon + seçim + not = aynı satır (sepette ayrı satırda dursa da).
const keyOf = (it: StationTicketItem) => JSON.stringify([it.name, [...it.details].sort(), it.note ?? ""]);

export function diffStationItems(before: StationTicketItem[], after: StationTicketItem[]): StationDiff {
  const delta = new Map<string, { item: StationTicketItem; qty: number }>();
  const add = (items: StationTicketItem[], sign: number) => {
    for (const it of items) {
      const cur = delta.get(keyOf(it)) ?? { item: it, qty: 0 };
      cur.qty += sign * Number(it.qty);
      delta.set(keyOf(it), cur);
    }
  };
  add(before, -1);
  add(after, 1);
  const pick = (sign: number) =>
    [...delta.values()]
      .filter((d) => d.qty * sign > 0)
      .map((d) => ({ ...d.item, qty: String(Math.abs(d.qty)) }));
  return { added: pick(1), removed: pick(-1) };
}

const line = (sign: string, it: StationTicketItem): ReceiptLine[] => [
  { k: "t", x: `${sign} ${it.qty} x ${it.name}`, s: 3, pt: 16, b: true },
  ...[...it.details, ...(it.note ? [`Not: ${it.note}`] : [])].map(
    (d): ReceiptLine => ({ k: "t", x: `     ${d}`, s: 2, pt: 13, b: true }),
  ),
];

export function buildStationChangeTicket(
  stationName: string,
  order: StationTicketOrder,
  after: StationTicketItem[],
  others: { name: string; items: StationTicketItem[] }[],
  diff: StationDiff,
  notesChanged: boolean,
): ReceiptLine[] {
  // İstasyonun bütün ürünleri çıkarıldı → yapılacak bir şey kalmadı.
  if (!after.length) {
    // Numara ve saat ilk fiştekiyle aynı yazılır → usta elindeki fişi bulur.
    return [
      ...buildStationTicket(stationName, order, [], []).slice(0, 2),
      { k: "t", x: "İPTAL - YAPMAYIN", s: 3, pt: 18, b: true, a: "c", box: true },
      { k: "sp", h: 4 },
      ...diff.removed.flatMap((it) => line("–", it)),
      { k: "sp", h: 10 },
    ];
  }
  return [
    { k: "t", x: "SİPARİŞ DEĞİŞTİ", s: 3, pt: 18, b: true, a: "c", box: true },
    { k: "t", x: "Önceki fişi atın", s: 2, pt: 13, b: true, a: "c" },
    { k: "sp", h: 4 },
    ...diff.removed.flatMap((it) => line("– ÇIKTI:", it)),
    ...diff.added.flatMap((it) => line("+ EKLENDİ:", it)),
    ...(notesChanged ? [{ k: "t", x: "MÜŞTERİ NOTU DEĞİŞTİ", s: 2, pt: 14, b: true } as const] : []),
    { k: "hr", solid: true, w: 2 },
    { k: "t", x: "SİPARİŞİN SON HALİ:", s: 2, pt: 13, b: true, a: "c" },
    ...buildStationTicket(stationName, order, after, others),
  ];
}
