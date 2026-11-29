// Yemeksepeti siparişinin parası — TEK KAYNAK (gün sonu, Komuta, sipariş detayı).
//
// Yemeksepeti'nin kendi hesabı (sipariş detayındaki "fatura"):
//   müşterinin ödediği − komisyon − joker ücreti − bunların KDV'si = net hakediş
// Bu rakamlar sipariş teslim edildikten birkaç saat sonra kesinleşir
// (billableStatus UNKNOWN → BILLABLE, netRevenue dolar). Kesinleşmeyen siparişte
// son siparişlerin ortalama kesinti oranıyla TAHMİN üretilir ve öyle işaretlenir.
//
// Kapıda ödemede (nakit / kapıda kart) para kasaya girer; kesinti Yemeksepeti'nin
// online ödemelerden yapacağı ödemeden düşülür. "Eline kalan" yine ödenen − kesinti.

import { connectDB } from "@/lib/mongodb";
import YemeksepetiOrderModel from "@/models/YemeksepetiOrder";

export type YsMethod = "online" | "cash" | "card" | "meal_card";

// Hesap için gereken alanlar (.lean() kaydından).
export type YsMoneyDoc = {
  status?: string | null;
  liveState?: string | null;
  subtotal?: number | null;
  discountTotal?: number | null;
  vendorDiscount?: number | null;
  customerTotal?: number | null;
  paymentType?: string | null;
  paymentLabel?: string | null;
  paymentMethod?: string | null;
  paid?: boolean | null;
  commissionAmount?: number | null;
  commissionRate?: number | null;
  jokerFee?: number | null;
  taxTotal?: number | null;
  netRevenue?: number | null;
  billableStatus?: string | null;
};

export const YS_MONEY_FIELDS = {
  status: 1,
  liveState: 1,
  subtotal: 1,
  discountTotal: 1,
  vendorDiscount: 1,
  customerTotal: 1,
  paymentType: 1,
  paymentLabel: 1,
  paymentMethod: 1,
  paid: 1,
  commissionAmount: 1,
  commissionRate: 1,
  jokerFee: 1,
  taxTotal: 1,
  netRevenue: 1,
  billableStatus: 1,
} as const;

export interface YsMoney {
  cancelled: boolean;
  method: YsMethod;
  onDoor: boolean; // para kapıda (kasaya) alındı
  listPrice: number; // sepet tutarı (indirim öncesi)
  discount: number; // toplam indirim (müşterinin ödediğinden zaten düşülü)
  vendorDiscount: number; // bunun işletmenin karşıladığı kısmı
  paid: number; // müşterinin ödediği
  final: boolean; // Yemeksepeti hakedişi kesinleştirdi mi
  detailed: boolean; // kesinti kalemleri (joker, KDV) okundu mu; değilse `other` hepsini içerir
  // Kesinti kalemleri (yalnız kesinleşmiş + detayı gelmiş siparişte dolu).
  commission: number | null;
  commissionRate: number | null;
  joker: number | null;
  tax: number | null;
  other: number | null; // kalan fark (+ kesinti / − Yemeksepeti'nin karşıladığı)
  fees: number; // toplam kesinti (tahminde tahmini)
  net: number; // eline kalan (tahminde tahmini)
}

const CANCELLED = /CANCEL|REJECT|EXPIRED/i;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function ysMethod(d: YsMoneyDoc): YsMethod {
  const type = (d.paymentType ?? "").toUpperCase();
  if (type === "ONLINE" || d.paid === true) return "online";
  const label = `${d.paymentLabel ?? ""} ${d.paymentMethod ?? ""}`.toLocaleLowerCase("tr");
  if (/yemek|meal|multinet|sodexo|pluxee|edenred|setcard|ticket|metropol/.test(label)) return "meal_card";
  if (type === "CREDIT_CARD" || /kart|card/.test(label)) return "card";
  return "cash";
}

// Kesinti oranı bilinmezken varsayılan: %12 komisyon + KDV ve biraz joker payı.
export const YS_DEFAULT_FEE_RATIO = 0.2;

export function ysMoney(d: YsMoneyDoc, feeRatio = YS_DEFAULT_FEE_RATIO): YsMoney {
  const cancelled = CANCELLED.test(d.liveState ?? "") || CANCELLED.test(d.status ?? "");
  const method = ysMethod(d);
  const listPrice = d.subtotal ?? 0;
  const discount = d.discountTotal ?? 0;
  const paid = d.customerTotal ?? Math.max(listPrice - discount, 0);
  const base = {
    cancelled,
    method,
    onDoor: method !== "online",
    listPrice,
    discount,
    vendorDiscount: d.vendorDiscount ?? 0,
    paid,
  };
  if (cancelled) {
    return { ...base, final: true, detailed: false, commission: null, commissionRate: null, joker: null, tax: null, other: null, fees: 0, net: 0 };
  }
  if (typeof d.netRevenue === "number") {
    const net = d.netRevenue;
    const fees = round2(paid - net);
    const r = (v: number | null | undefined) => (typeof v === "number" ? round2(v) : null);
    const commission = r(d.commissionAmount);
    const joker = r(d.jokerFee);
    const tax = r(d.taxTotal);
    // Kalem dökümü yalnız sipariş detayında gelir (KDV oradan). Gelmediyse
    // komisyon dışındaki fark "joker, KDV ve diğer" diye tek kalemde kalır.
    const detailed = tax != null;
    const known = (commission ?? 0) + (joker ?? 0) + (tax ?? 0);
    const rest = commission != null || detailed ? round2(fees - known) : null;
    return {
      ...base,
      final: true,
      detailed,
      commission,
      commissionRate: d.commissionRate ?? null,
      joker,
      tax,
      other: rest != null && Math.abs(rest) >= 0.5 ? rest : rest != null ? 0 : null,
      fees,
      net,
    };
  }
  const fees = round2(paid * feeRatio);
  return {
    ...base,
    final: false,
    detailed: false,
    commission: null,
    commissionRate: d.commissionRate ?? null,
    joker: null,
    tax: null,
    other: null,
    fees,
    net: round2(paid - fees),
  };
}

// Son kesinleşmiş siparişlerin ortalama kesinti oranı (kesinti / ödenen).
// Tahmini neti gerçeğe yaklaştırır; az örnek varsa varsayılan oran.
let ratioCache: { at: number; value: number } | null = null;
export async function ysFeeRatio(): Promise<number> {
  if (ratioCache && Date.now() - ratioCache.at < 10 * 60 * 1000) return ratioCache.value;
  await connectDB();
  const rows = await YemeksepetiOrderModel.find({
    netRevenue: { $ne: null },
    customerTotal: { $gt: 0 },
  })
    .select({ netRevenue: 1, customerTotal: 1 })
    .sort({ placedAt: -1 })
    .limit(60)
    .lean<{ netRevenue: number; customerTotal: number }[]>();
  let paid = 0;
  let fees = 0;
  for (const r of rows) {
    paid += r.customerTotal;
    fees += r.customerTotal - r.netRevenue;
  }
  const value = rows.length >= 3 && paid > 0 ? Math.min(Math.max(fees / paid, 0.05), 0.5) : YS_DEFAULT_FEE_RATIO;
  ratioCache = { at: Date.now(), value };
  return value;
}

// Bir zaman aralığındaki Yemeksepeti siparişleri (gün sonu / Komuta için).
export type YsPeriodDoc = YsMoneyDoc & {
  orderId: string;
  shortCode?: string | null;
  placedAt?: Date | null;
  customerName?: string | null;
  customerPhone?: string | null;
  district?: string | null;
  address?: { area?: string | null } | null;
  city?: string | null;
  courier?: string | null;
  deliveredAt?: Date | null;
  deliveryDurationMin?: number | null;
  lines?: { name?: string | null; quantity?: number | null; unitPrice?: number | null }[] | null;
  liveLines?: { name?: string | null; quantity?: number | null; unitPrice?: number | null }[] | null;
};

export async function ysOrdersBetween(start: Date, end: Date): Promise<YsPeriodDoc[]> {
  await connectDB();
  return YemeksepetiOrderModel.find({ placedAt: { $gte: start, $lt: end } })
    .select({
      ...YS_MONEY_FIELDS,
      orderId: 1,
      shortCode: 1,
      placedAt: 1,
      customerName: 1,
      customerPhone: 1,
      district: 1,
      "address.area": 1,
      city: 1,
      courier: 1,
      deliveredAt: 1,
      deliveryDurationMin: 1,
      "lines.name": 1,
      "lines.quantity": 1,
      "lines.unitPrice": 1,
      "liveLines.name": 1,
      "liveLines.quantity": 1,
      "liveLines.unitPrice": 1,
    })
    .sort({ placedAt: -1 })
    .lean<YsPeriodDoc[]>();
}

// Ürün satırları: geçmiş detayı (opsiyonlu) varsa o, yoksa canlıdaki.
export function ysLines(d: YsPeriodDoc): { name: string; qty: number; amount: number }[] {
  const src = d.lines?.length ? d.lines : (d.liveLines ?? []);
  return src.map((l) => ({
    name: l.name || "—",
    qty: l.quantity ?? 1,
    amount: (l.unitPrice ?? 0) * (l.quantity ?? 1),
  }));
}

// Mahalle ("Safa İstanbul" → "Safa").
export function ysDistrict(d: YsPeriodDoc): string | null {
  const city = d.city?.trim() ?? "";
  const area = (d.address?.area ?? "").trim().replace(new RegExp(`\\s*${city}$`, "i"), "").trim();
  return area || d.district?.trim() || null;
}
