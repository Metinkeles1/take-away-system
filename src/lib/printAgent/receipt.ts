// Kasadaki yazıcı programının bastığı fişler. Sunucu fişi SATIR listesi
// olarak üretir, program sadece çizer → fiş düzeni değişince programa dokunmak
// gerekmez. Satır tipleri (agents/trendyol-yazici/agent.ps1 ile aynı sözleşme):
//   { k: "t",  x: metin, s: boyut, b: kalın, a: "l" | "c" | "r", box: çerçeve }
//   { k: "r",  l: sol metin, r: sağ metin, s, b }    (etiket + tutar gibi)
//   { k: "r3", c: [ürün, adet, tutar], s, b, u: alt çizgi, x: eski program için düz metin }
//   { k: "hr", solid: düz çizgi, w: kalınlık }      (varsayılan: ince kesik çizgi)
//   { k: "sp", h? }                                  (boşluk; h = yükseklik)
//   { k: "stars" }                                   (ortada 5 dolu yıldız)
//   { k: "qr", m: karekod satırları ("1"/"0"), w: kenar, x: kalın yazı, n: alt satır }
//                                                    (karekod solda, yazılar sağında)
// Boyut (s): 1 normal · 2 orta · 3 büyük · 4 çok büyük. Ayrıca pt (tam punto) ve
// f: "m" (Consolas, panel fişiyle aynı yazı) verilebilir; eski program bunları
// bilmez, s'ye düşer.

import type { TrendyolPackage } from "@/lib/integrations/trendyol/client";
import { mapTrendyolPackageToOrder } from "@/lib/integrations/trendyol/courierMap";
import { lineChoiceGroups, type ChoiceGroup } from "@/lib/integrations/trendyol/packageUtils";
import type { CustomerOpenAccounts, DebtPrintMode, Order } from "@/types";

type Size = 1 | 2 | 3 | 4;
type Font = { pt?: number; f?: "m" };

export type ReceiptLine =
  | ({ k: "t"; x: string; s?: Size; b?: boolean; a?: "l" | "c" | "r"; box?: boolean } & Font)
  | ({ k: "r"; l: string; r: string; s?: Size; b?: boolean } & Font)
  | ({ k: "r3"; c: [string, string, string]; x: string; s?: Size; b?: boolean; u?: boolean } & Font)
  | { k: "hr"; solid?: boolean; w?: number }
  | { k: "sp"; h?: number }
  | { k: "stars" }
  | { k: "qr"; m: string[]; w: number; x: string; n?: string };

const TZ = "Europe/Istanbul";

const money = (n: number) =>
  `${n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;

// Ürün tablosundaki tutar: "TL" yok → ürün adına yer kalsın.
const price = (n: number) =>
  n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const clock = (d: Date) =>
  d.toLocaleString("tr-TR", {
    timeZone: TZ,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

const BRAND: Record<string, string> = {
  pluxee: "Pluxee",
  multinet: "Multinet",
  edenred: "Edenred",
  setcard: "Setcard",
  metropol: "Metropol",
  tokenflex: "Tokenflex",
};

// Ödeme kutusu: sadece yöntem. "Tahsil et" vb. yazılmaz, yöntem yeterince açık.
function paymentTitle(method: string, prepaid: boolean | undefined, brand: string | undefined): string {
  if (prepaid) return "ONLİNE ÖDENDİ";
  const b = brand ? ` · ${BRAND[brand] ?? brand}` : "";
  if (method === "card") return "KAPIDA KREDİ KARTI";
  if (method === "meal_card") return `KAPIDA YEMEK KARTI${b}`;
  return "KAPIDA NAKİT";
}

// ─── Kasa fişi (Trendyol / Yemeksepeti / panel siparişi) ───────────────────
// Hepsi aynı düzen: kurye aradığını hep aynı yerde bulsun. Tarayıcıdaki
// ThermalReceipt de bu sırayı izler. Consolas, küçük punto, çerçeveli
// kutular. Okuma sırası işe göre: ödeme → not → adres → ürünler → toplam.
// Punto değerleri panel fişindeki px'lerin karşılığı (13px · 11px · 15px · 17px).
const N = 9.75; // normal
const SM = 8.25; // küçük (başlık, dipnot)
const MD = 11.25; // adres, fiş başlığı
const LG = 12.75; // toplam

const fallbackSize = (pt: number): Size => (pt >= LG ? 3 : pt >= MD ? 2 : 1);

const T = (x: string, pt: number, o: { b?: boolean; a?: "l" | "c" | "r"; box?: boolean } = {}): ReceiptLine => ({
  k: "t",
  x,
  pt,
  f: "m",
  s: fallbackSize(pt),
  ...o,
});

const R = (l: string, r: string, pt: number, b?: boolean): ReceiptLine => ({
  k: "r",
  l,
  r,
  pt,
  f: "m",
  s: fallbackSize(pt),
  b,
});

const R3 = (c: [string, string, string], pt: number, o: { b?: boolean; u?: boolean } = {}): ReceiptLine => ({
  k: "r3",
  c,
  x: `${c[1]} ${c[0]}  ${c[2]}`,
  pt,
  f: "m",
  s: fallbackSize(pt),
  ...o,
});

interface PlatformItem {
  qty: number;
  name: string;
  total: number;
  details: string[];
  removed: string[];
  note?: string;
}

interface OrderReceipt {
  title: string; // "TRENDYOL · KONAK KEBAP" · "YEMEKSEPETİ"
  warning?: { title: string; lines: string[] }; // otomatik kabul edilemedi vb.
  number: string;
  createdAt: Date;
  payment: string;
  paymentNotes?: string[]; // kutunun altında: IBAN, açık hesap
  pickup?: boolean;
  notes?: string;
  customer: { name?: string; phone?: string; address?: string; detail?: string; district?: string; pin?: string };
  items: PlatformItem[];
  subtotal?: number;
  discount?: { label: string; amount: number };
  deliveryFee?: number;
  total: number;
  afterTotal?: ReceiptLine[]; // eski açık hesap dökümü
}

// footer: müşteriye değerlendirme alanı (bkz. feedback.ts), fişin en altında.
function buildOrderReceipt(d: OrderReceipt, footer: ReceiptLine[] = []): ReceiptLine[] {
  const out: ReceiptLine[] = [];
  out.push(T(d.title.toLocaleUpperCase("tr"), MD, { b: true, a: "c" }));
  out.push({ k: "hr", solid: true });

  if (d.warning) {
    out.push(T(d.warning.title, N, { b: true, a: "c", box: true }));
    for (const l of d.warning.lines) out.push(T(l, SM, { a: "c" }));
  }

  out.push(R(`Sipariş #${d.number}`, clock(d.createdAt), N, true));
  out.push(T(d.payment, N, { b: true, a: "c", box: true }));
  for (const l of d.paymentNotes ?? []) out.push(T(l, N, { b: true, a: "c" }));
  if (d.pickup) out.push(T("GEL-AL · Müşteri gelip alacak", N, { b: true, a: "c" }));
  if (d.notes?.trim()) out.push(T(`NOT: ${d.notes.trim()}`, N, { b: true, box: true }));

  // Adres — kuryenin aradığı bilgi, fişte büyütülen tek yer.
  const c = d.customer;
  out.push({ k: "hr" });
  out.push(T(d.pickup ? "MÜŞTERİ" : "TESLİMAT ADRESİ", SM, { b: true }));
  if (!d.pickup && c.address) out.push(T(c.address, MD, { b: true }));
  const sub = d.pickup ? [] : [c.detail, c.district].filter(Boolean);
  if (sub.length) out.push(T(sub.join(" · "), N));
  if (c.name) out.push(R(c.name, c.phone ?? "", N, true));
  else if (c.phone) out.push(T(c.phone, MD, { b: true })); // telefon müşterisi: ad yok
  if (c.pin) out.push(T(`Arama kodu: ${c.pin}`, SM));

  // Ürünler — panel fişindeki gibi ÜRÜN / AD / TUTAR tablosu.
  out.push({ k: "hr" });
  out.push(T("SİPARİŞ", SM, { b: true }));
  out.push(R3(["ÜRÜN", "AD", "TUTAR"], SM, { b: true, u: true }));
  for (const it of d.items) {
    out.push(R3([it.name, `x${it.qty}`, price(it.total)], N, { b: true }));
    // Seçimler kalın (ince yazı termal yazıcıda silik çıkıyordu) ve her biri
    // ayrı satırda: menülerde virgüllü tek satır okunmuyordu.
    for (const d of it.details) out.push(T(`  • ${d}`, N, { b: true }));
    if (it.removed.length) {
      out.push(T(`  – ${it.removed.map((r) => r.toLocaleUpperCase("tr")).join(", ")} İSTEMİYOR`, N, { b: true }));
    }
    if (it.note) out.push(T(`  Not: ${it.note}`, N, { b: true }));
  }

  // Toplam — ara kalemler yalnız toplamdan farklıysa.
  out.push({ k: "hr", solid: true });
  const hasBreakdown = !!d.discount?.amount || !!d.deliveryFee;
  if (hasBreakdown && d.subtotal != null) out.push(R("Ara toplam", price(d.subtotal), SM));
  if (d.discount?.amount) out.push(R(d.discount.label, `-${price(d.discount.amount)}`, SM));
  if (d.deliveryFee) out.push(R("Teslimat", price(d.deliveryFee), SM));
  if (hasBreakdown) out.push({ k: "hr", solid: true, w: 2 });
  out.push(R("TOPLAM", money(d.total), LG, true));
  out.push(...(d.afterTotal ?? []));
  out.push(...footer);
  out.push({ k: "sp", h: 12 });
  return out;
}

// "Pide Seçimi: Kuşbaşılı + Kaşarlı" · fiyatlı seçimde "(+249,00)".
export function choiceGroupText(g: ChoiceGroup, withPrice: boolean): string {
  const items = g.items
    .map((i) => `${i.name}${withPrice && i.price ? ` (+${price(i.price)})` : ""}`)
    .join(" + ");
  return g.label ? `${g.label}: ${items}` : items;
}

export function buildTrendyolReceipt(
  p: TrendyolPackage,
  opts: {
    accountName: string;
    accepted: boolean;
    prepMinutes?: number;
    acceptError?: string;
    groupName?: (id: number) => string | undefined;
    footer?: ReceiptLine[];
  },
): ReceiptLine[] {
  const o = mapTrendyolPackageToOrder(p);
  return buildOrderReceipt({
    title: `TRENDYOL · ${opts.accountName}`,
    warning: opts.accepted
      ? undefined
      : {
          title: "!!! OTOMATİK KABUL EDİLEMEDİ !!!",
          lines: ["Trendyol ekranından elle kabul edin.", ...(opts.acceptError ? [opts.acceptError.slice(0, 160)] : [])],
        },
    number: String(p.orderNumber),
    createdAt: new Date(p.packageCreationDate),
    payment: paymentTitle(o.payment.method, o.payment.prepaid, o.payment.mealCardBrand),
    pickup: !!p.storePickupSelected,
    notes: o.notes,
    customer: {
      name: o.customer.name,
      phone: o.customer.phone,
      address: o.customer.address,
      detail: o.customer.addressDetail,
      district: o.customer.district,
      pin: o.callPin,
    },
    items: p.lines.map((line) => {
      const qty = line.items?.length || 1;
      const c = lineChoiceGroups(line, opts.groupName);
      return {
        qty,
        name: line.name,
        total: (line.unitSellingPrice ?? line.price ?? 0) * qty,
        details: c.groups.map((g) => choiceGroupText(g, true)),
        removed: c.removed,
      };
    }),
    total: o.total,
  }, opts.footer);
}

// ─── Yemeksepeti kasa fişi ─────────────────────────────────────────────────
// Sistem siparişi otomatik kabul edince basılır. Düzen Trendyol fişiyle aynı.
export function buildYemeksepetiReceipt(o: Order, footer: ReceiptLine[] = []): ReceiptLine[] {
  return buildOrderReceipt({
    title: "YEMEKSEPETİ",
    number: String(o.orderCode ?? o.orderNumber),
    createdAt: new Date(o.createdAt),
    payment: paymentTitle(o.payment.method, o.payment.prepaid, o.payment.mealCardBrand),
    notes: o.notes,
    customer: {
      name: o.customer.name,
      phone: o.customer.phone ? fmtPhone(o.customer.phone) : undefined,
      address: o.customer.address,
      detail: o.customer.addressDetail,
      district: o.customer.district,
    },
    items: (o.items ?? []).map((it) => ({
      qty: it.quantity ?? 1,
      name: it.product?.name ?? "Ürün",
      total: it.totalPrice ?? 0,
      details: it.options ?? [],
      removed: [],
      note: it.note?.trim() || undefined,
    })),
    subtotal: o.subtotal,
    discount: o.discount?.amount
      ? { label: o.discount.type === "percent" ? `İndirim (%${o.discount.value})` : "İndirim", amount: o.discount.amount }
      : undefined,
    deliveryFee: o.deliveryFee,
    total: o.total,
  }, footer);
}

// ─── İstasyon fişi (Ocakbaşı / Fırın…) ──────────────────────────────────────
// Fiyatsız, büyük yazı: usta yalnız kendi ürünlerini görür. Adres/tutar kasa
// fişinde. Siparişin başka istasyonda da ürünü varsa altta not düşülür ki
// iki taraf birlikte hazırlasın.

export interface StationTicketItem {
  qty: string; // "2" · "1.5 porsiyon" gibi
  name: string;
  details: string[]; // seçimler / ekstralar
  removed: string[]; // "soğan" → "SOĞAN İSTEMİYOR"
  note?: string;
  unmatched?: boolean; // menüde bulunamadı → fişte "(?)"
}

export interface StationTicketOrder {
  source: string; // "PANEL" · "TRENDYOL · Kebapçı X" · "YEMEKSEPETİ"
  number: string;
  createdAt: Date;
  notes?: string;
}

export function buildStationTicket(
  stationName: string,
  order: StationTicketOrder,
  items: StationTicketItem[],
  others: { name: string; items: StationTicketItem[] }[],
  footer: ReceiptLine[] = [], // "ŞU AN BEKLEYEN" toplamı (bkz. backlog.ts)
): ReceiptLine[] {
  // Salon POS fişiyle aynı dil: usta tezgâhtan, uzaktan okur → önem sırası
  // boyuta yansır. pt = tam punto; eski kasa programı s'ye düşer.
  const tr = (x: string) => x.toLocaleUpperCase("tr");
  // Trendyol numarası 11 hane (11913180094): 22 puntoda tarihle aynı satıra
  // sığmıyor, "#119 / 1318 / 0094" diye üç satıra bölünüyordu. Ustaya son 4
  // hane yeter (kasa fişindeki numaranın sonuyla eşleşir); tarih yerine saat.
  const no = order.number.length > 5 ? order.number.slice(-4) : order.number;
  const hhmm = order.createdAt.toLocaleTimeString("tr-TR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const out: ReceiptLine[] = [
    { k: "t", x: `${tr(stationName)} · ${order.source}`, s: 1, pt: 10, b: true, a: "c" },
    { k: "r", l: `#${no}`, r: hhmm, s: 4, pt: 22, b: true },
  ];
  // Usta ilk bakışta bilsin: başka istasyonu bekleyecek mi, hemen mi çıkacak.
  const banner = others.length
    ? `${others.map((o) => tr(o.name)).join(" + ")} İLE BİRLİKTE`
    : `SADECE ${tr(stationName)} - HEMEN`;
  out.push({ k: "t", x: banner, s: 2, pt: 13, b: true, a: "c", box: true });
  out.push({ k: "sp", h: 4 });

  // Ürünler arası ince kesik çizgi: her ürün ayrı blok okunur.
  items.forEach((it, i) => {
    if (i) out.push({ k: "hr" });
    out.push({ k: "t", x: `${it.qty} x ${it.name}${it.unmatched ? " (?)" : ""}`, s: 3, pt: 18, b: true });
    for (const d of it.details) out.push({ k: "t", x: `   • ${d}`, s: 2, pt: 14, b: true });
    for (const r of it.removed) out.push({ k: "t", x: `   – ${r} İSTEMİYOR`, s: 2, pt: 14, b: true });
    if (it.note) out.push({ k: "t", x: `   Not: ${it.note}`, s: 2, pt: 14, b: true });
  });

  if (order.notes) {
    out.push({ k: "hr", solid: true });
    out.push({ k: "t", x: "MÜŞTERİ NOTU:", s: 1, pt: 11, b: true });
    out.push({ k: "t", x: order.notes, s: 2, pt: 14, b: true });
  }

  // Bekleyeceği istasyon(lar): kutu + ürünleri ortada. Usta hazırlamaz, bekler.
  if (others.length) {
    out.push({ k: "sp", h: 4 }, { k: "hr", solid: true, w: 2 });
    out.push({ k: "t", x: `BEKLE: ${others.map((o) => tr(o.name)).join(" + ")}`, s: 2, pt: 14, b: true, a: "c", box: true });
    for (const o of others) {
      if (others.length > 1) out.push({ k: "t", x: `${o.name}:`, s: 1, pt: 11, b: true, a: "c" });
      for (const it of o.items) out.push({ k: "t", x: `${it.qty} x ${it.name}`, s: 2, pt: 13, b: true, a: "c" });
    }
  }
  out.push(...footer);
  out.push({ k: "sp", h: 10 });
  return out;
}

export function buildStationTestTicket(stationName: string, printerName: string): ReceiptLine[] {
  return [
    { k: "t", x: stationName.toLocaleUpperCase("tr"), s: 4, b: true, a: "c" },
    { k: "t", x: "İSTASYON DENEME FİŞİ", s: 2, b: true, a: "c" },
    { k: "hr" },
    { k: "r", l: "Saat", r: clock(new Date()), s: 1 },
    { k: "r", l: "Yazıcı", r: printerName || "Bilgisayarın varsayılanı", s: 1 },
    { k: "t", x: "Bu istasyonun fişleri buradan çıkacak.", s: 1, a: "c" },
    { k: "sp" },
  ];
}

export function buildTestReceipt(accountNames: string[], printerName: string): ReceiptLine[] {
  const now = new Date();
  return [
    { k: "t", x: "DENEME FİŞİ", s: 4, b: true, a: "c" },
    { k: "hr" },
    { k: "t", x: "Trendyol Yazıcı çalışıyor.", s: 2, b: true, a: "c" },
    { k: "r", l: "Saat", r: clock(now), s: 1 },
    { k: "r", l: "Yazıcı", r: printerName || "Windows varsayılanı", s: 1 },
    { k: "hr" },
    { k: "t", x: "Bağlı işletmeler:", s: 1, b: true },
    ...accountNames.map((n) => ({ k: "t" as const, x: `• ${n}`, s: 2 as const })),
    { k: "hr" },
    { k: "t", x: "Türkçe karakter testi: ğüşıöç ĞÜŞİÖÇ", s: 1, a: "c" },
    { k: "sp" },
  ];
}

// ─── Panel siparişi kasa fişi ───────────────────────────────────────────────
// Telefondan girilen siparişte "Kasa yazıcısından bas" seçilince kasa programı
// basar. Düzen uygulama fişleriyle, içerik tarayıcıdaki ThermalReceipt ile aynı.

const PANEL_PAY: Record<string, string> = {
  cash: "NAKİT",
  card: "KREDİ/BANKA KARTI",
  online: "ONLINE ÖDEME",
  meal_card: "YEMEK KARTI",
  iban: "IBAN / HAVALE",
};

const SHORT_PORTION: Record<string, string> = { half: "0.5", one_and_half: "1.5" };

const fmtPhone = (phone: string) => {
  const d = phone.replace(/\D/g, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)} ${d.slice(6, 8)} ${d.slice(8)}` : phone;
};

export function buildPanelReceipt(
  o: Order,
  { shopName, footer }: { shopName: string; footer: ReceiptLine[] },
  openAccounts?: CustomerOpenAccounts | null,
  debtMode: DebtPrintMode = "detail",
): ReceiptLine[] {
  const label = (method: string, brand?: string) =>
    `${PANEL_PAY[method] ?? "—"}${method === "meal_card" && brand ? ` · ${BRAND[brand] ?? brand}` : ""}`;
  const pay = o.payment;
  const paymentNotes: string[] = [];
  if (o.paymentStatus === "open") paymentNotes.push("AÇIK HESAP (ödenmedi)");
  if (pay.method === "iban") {
    if (pay.ibanName) paymentNotes.push(pay.ibanName);
    if (pay.ibanNumber) paymentNotes.push(pay.ibanNumber);
  }

  const debt: ReceiptLine[] = [];
  if (debtMode !== "none" && openAccounts && openAccounts.orders.length > 0) {
    debt.push({ k: "hr" });
    debt.push(R(`ESKİ AÇIK HESAP (${openAccounts.count})`, money(openAccounts.total), N, true));
    for (const d of debtMode === "detail" ? openAccounts.orders : []) {
      const day = new Date(d.createdAt).toLocaleDateString("tr-TR", { timeZone: TZ, day: "2-digit", month: "short" });
      debt.push(R(`#${d.orderNumber} · ${day}`, price(d.total), N));
      for (const it of d.items) debt.push(T(`  ${it.quantity}x ${it.name}`, SM));
    }
    debt.push({ k: "hr", solid: true, w: 2 });
    debt.push(R("GENEL TOPLAM", money(o.total + openAccounts.total), LG, true));
  }

  // Karekodlu yorum isteği "Afiyet olsun"u zaten taşır; yoksa kapanış yazısı.
  const closing: ReceiptLine[] = footer.some((l) => l.k === "qr")
    ? []
    : [{ k: "hr" }, T("Afiyet olsun!", N, { b: true, a: "c" })];

  return buildOrderReceipt({
    title: shopName,
    number: String(o.orderNumber),
    createdAt: new Date(o.createdAt),
    payment: pay.split?.length
      ? pay.split.map((p) => `${label(p.method, p.mealCardBrand)}: ${money(p.amount)}`).join("\n")
      : label(pay.method, pay.mealCardBrand),
    paymentNotes,
    notes: o.notes,
    customer: {
      name: o.customer.name?.trim() || undefined,
      phone: o.customer.phone ? fmtPhone(o.customer.phone) : undefined,
      address: o.customer.address,
      detail: o.customer.addressDetail,
      district: o.customer.district,
    },
    items: (o.items ?? []).map((it) => {
      const portion = it.portion ? SHORT_PORTION[it.portion.size] : undefined;
      return {
        qty: it.quantity ?? 1,
        name: `${it.product?.name ?? "Ürün"}${portion ? ` ${portion}` : ""}`,
        total: it.totalPrice ?? 0,
        details: (it.options ?? []).map((opt) => {
          const extra = it.optionExtras?.find((e) => e.label === opt)?.price;
          return `${opt.toLocaleUpperCase("tr")}${extra ? ` (+${extra})` : ""}`;
        }),
        removed: [],
        note: it.note?.trim() || undefined,
      };
    }),
    subtotal: o.subtotal,
    discount: o.discount?.amount
      ? { label: o.discount.type === "percent" ? `İndirim (%${o.discount.value})` : "İndirim", amount: o.discount.amount }
      : undefined,
    deliveryFee: o.deliveryFee,
    total: o.total,
    afterTotal: debt,
  }, [...closing, ...footer]);
}
