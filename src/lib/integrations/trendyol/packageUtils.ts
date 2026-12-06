// Trendyol paketinden türetilen ortak alanlar — dashboard raporu ve sipariş
// arşivi aynı hesabı kullansın diye tek yerde.

import type { TrendyolModifierProduct, TrendyolPackage, TrendyolPackageLine } from "./client";

export interface LineCustomization {
  modifiers: { name: string; price: number }[]; // porsiyon / seçim
  extras: { name: string; price: number }[]; // ekstra malzeme
  removed: string[]; // çıkarılan malzeme ("soğansız")
}

// Satırın özelleştirmelerini düzleştirir. Seçimler iç içe gelebilir (seçimin de
// kendi ekstra/çıkarılan malzemesi olabilir) → hepsi tek listeye toplanır.
export function lineCustomization(line: TrendyolPackageLine): LineCustomization {
  const out: LineCustomization = { modifiers: [], extras: [], removed: [] };
  const take = (src: {
    modifierProducts?: TrendyolModifierProduct[];
    extraIngredients?: { name: string; price?: number }[];
    removedIngredients?: { name: string }[];
  }) => {
    for (const e of src.extraIngredients ?? []) {
      if (e.name) out.extras.push({ name: e.name, price: e.price ?? 0 });
    }
    for (const r of src.removedIngredients ?? []) if (r.name) out.removed.push(r.name);
    for (const m of src.modifierProducts ?? []) {
      if (m.name) out.modifiers.push({ name: m.name, price: m.price ?? 0 });
      take(m);
    }
  };
  take(line);
  return out;
}

// Fiş için: seçimler Trendyol'daki seçim grubuna göre toplanır, grup başına
// bir satır ("Pide Seçimi: Kuşbaşılı + Kaşarlı"). Düz liste menülerde
// okunmuyordu ("Kaşarlı, Kaşarlı Olsun" hangisi pide, hangisi ek?). Grup adı
// bilinmiyorsa (menü okunamadı) etiketsiz satır kalır. Ekstra malzeme ayrı satır.
export interface ChoiceGroup {
  label?: string;
  items: { name: string; price: number }[];
}

export function lineChoiceGroups(
  line: TrendyolPackageLine,
  groupName: (id: number) => string | undefined = () => undefined,
): { groups: ChoiceGroup[]; removed: string[] } {
  const groups: ChoiceGroup[] = [];
  const byId = new Map<number, ChoiceGroup>();
  const extras: ChoiceGroup = { label: "Ekstra", items: [] };
  const removed: string[] = [];
  const take = (src: {
    modifierProducts?: TrendyolModifierProduct[];
    extraIngredients?: { name: string; price?: number }[];
    removedIngredients?: { name: string }[];
  }) => {
    for (const e of src.extraIngredients ?? []) if (e.name) extras.items.push({ name: e.name, price: e.price ?? 0 });
    for (const r of src.removedIngredients ?? []) if (r.name) removed.push(r.name);
    for (const m of src.modifierProducts ?? []) {
      if (m.name) {
        const id = m.modifierGroupId;
        let g = id != null ? byId.get(id) : undefined;
        if (!g) {
          g = { label: id != null ? groupName(id)?.trim() || undefined : undefined, items: [] };
          if (id != null) byId.set(id, g);
          groups.push(g);
        }
        g.items.push({ name: m.name, price: m.price ?? 0 });
      }
      take(m);
    }
  };
  take(line);
  if (extras.items.length) groups.push(extras);
  return { groups, removed };
}

// İptal/tedarik edilemedi → ciroya ve sipariş sayısına girmez.
export const NON_REVENUE_STATUSES = new Set(["Cancelled", "UnSupplied"]);

export const PAYMENT_LABEL: Record<string, string> = {
  cash: "Nakit",
  card: "Kapıda Kart",
  online: "Online Kart",
  meal_card: "Yemek Kartı",
};

// Arşiv kaydı online mı ödenmiş (kurye tahsilat yapmadı)? Kapıda kodla ödenen
// yemek kartı (mealCardSource "on_delivery") kapıda sayılır.
export function archivedIsPrepaid(d: {
  paymentKey?: string | null;
  mealCardSource?: string | null;
}): boolean {
  const key = d.paymentKey ?? "online";
  if (key === "online") return true;
  if (key === "meal_card") return d.mealCardSource !== "on_delivery";
  return false;
}

// Arşiv kaydının ödeme etiketi, kanal açıkça yazılı: "Kapıda Nakit",
// "Online · Yemek Kartı · Multinet", "Kapıda Yemek Kartı · Pluxee" …
export function archivedPaymentLabel(d: {
  paymentKey?: string | null;
  mealCardBrand?: string | null;
  mealCardSource?: string | null;
}): string {
  const key = d.paymentKey ?? "online";
  if (key === "meal_card") {
    const base = archivedIsPrepaid(d) ? "Online · Yemek Kartı" : "Kapıda Yemek Kartı";
    return d.mealCardBrand ? `${base} · ${d.mealCardBrand}` : base;
  }
  if (key === "cash") return "Kapıda Nakit";
  return PAYMENT_LABEL[key] ?? "—";
}

// Trendyol'un yemek kartı identifier'larını ortak marka adına normalize eder.
// cardSourceType (online ödeme) ve onDelivery.paymentType (kapıda kod) için ortak.
export function normalizeMealCardBrand(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const s = raw.toUpperCase();
  if (s.includes("MULTINET")) return "Multinet";
  if (s.includes("SODEXO") || s.includes("PLUXEE")) return "Sodexo / Pluxee";
  if (s.includes("METROPOL")) return "Metropol";
  if (s.includes("TICKET")) return "Ticket";
  if (s.includes("SETCARD") || s.includes("SET_CARD")) return "Setcard";
  if (s.includes("EDENRED") || s.includes("WINWIN") || s.includes("WIN_WIN")) return "Edenred";
  if (s.includes("TOKENFLEX") || s.includes("TOKEN_FLEX")) return "TokenFlex";
  if (s.includes("PAYE")) return "Paye";
  if (s.includes("SMARTPAY") || s.includes("SMART_PAY")) return "SmartPay";
  return null;
}

// Trendyol paymentType -> proje genelindeki ortak ödeme key'i (PAYMENT_LABELS).
// On-delivery için sub-type (CASH/CARD) okunur, yoksa "cash" varsayılır.
export function paymentKey(p: TrendyolPackage): string {
  const t = p.payment?.paymentType;
  if (t === "PAY_WITH_CARD") return "online";
  if (t === "PAY_WITH_MEAL_CARD") return "meal_card";
  if (t === "PAY_WITH_ON_DELIVERY") {
    const sub = p.payment?.onDelivery?.paymentType?.toUpperCase();
    if (sub === "CARD") return "card";
    if (sub === "CASH" || !sub) return "cash";
    // METROPOL_CODE / MULTINET_CODE vb. → "kod ile" yemek kartı. Para kapıda DEĞİL,
    // sağlayıcıdan bankaya gelir → online yemek kartı gibi hakedişe yazılır.
    if (normalizeMealCardBrand(sub)) return "meal_card";
    return "cash";
  }
  return "online";
}

// Bir paketin yemek kartı bilgisini (varsa) çıkarır. Yoksa null döner.
export function mealCardInfo(
  p: TrendyolPackage,
): { brand: string; source: "online" | "on_delivery" } | null {
  const t = p.payment?.paymentType;
  if (t === "PAY_WITH_MEAL_CARD") {
    const brand = normalizeMealCardBrand(p.payment?.mealCard?.cardSourceType) ?? "Diğer";
    return { brand, source: "online" };
  }
  if (t === "PAY_WITH_ON_DELIVERY") {
    const sub = p.payment?.onDelivery?.paymentType;
    const brand = normalizeMealCardBrand(sub);
    if (brand) return { brand, source: "on_delivery" };
  }
  return null;
}

// Satıcının karşıladığı indirim (promosyon + kupon).
export function sellerDiscount(p: TrendyolPackage): number {
  return (
    (p.promotions ?? []).reduce((s, pr) => s + (pr.totalSellerAmount ?? 0), 0) +
    (p.coupon?.totalSellerAmount ?? 0)
  );
}

// Settlement'a düşmemiş siparişte (yemek kartı / henüz vadesi gelmemiş) hakediş
// tahmini için oran — trendyolDashboard'daki FALLBACK ile aynı.
export const FALLBACK_COMMISSION_RATE = 0.138;

// Arşiv kaydının hakedişi: gerçek settlement toplamı, yoksa tahmin.
export function archivedNet(d: {
  netRevenue?: number | null;
  netTotal?: number | null;
  totalPrice?: number | null;
}): { net: number; estimated: boolean } {
  if (d.netRevenue != null) return { net: d.netRevenue, estimated: false };
  return {
    net: (d.netTotal ?? d.totalPrice ?? 0) * (1 - FALLBACK_COMMISSION_RATE),
    estimated: true,
  };
}
