// MigrosOrder kaydını panelin/kurye ekranının `Order` şekline çevirir — Migros
// siparişi de mevcut kart, rota ve geçmiş listesi koduyla aynen çizilsin.
// id = `mg-<orderId>`, externalRef = orderId, source = "migros".

import type { Order, OrderItem, PaymentMethod, ProductCategory } from "@/types";

export type MgOrderDoc = {
  orderId: number;
  status?: string | null;
  deliveryProvider?: string | null;
  deliveryStatus?: string | null;
  migrosCourierName?: string | null;
  placedAt?: Date | null;
  updatedAt?: Date | null;
  shortCode?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  address?: string | null;
  addressDirection?: string | null;
  town?: string | null;
  district?: string | null;
  lat?: number | null;
  lng?: number | null;
  customerTotal?: number | null;
  total?: number | null;
  paymentName?: string | null;
  paymentLabel?: string | null;
  isOnlinePayment?: boolean | null;
  note?: string | null;
  saveGreen?: boolean | null;
  contactless?: boolean | null;
  ringDoorBell?: boolean | null;
  lines?: {
    productId?: string | null;
    name?: string | null;
    quantity?: number | null;
    total?: number | null;
    note?: string | null;
    options?: { name?: string | null; excluded?: boolean | null }[] | null;
  }[] | null;
  migrosStep?: string | null;
  syncError?: string | null;
  cancelledAt?: Date | null;
  courier?: string | null;
  shippedAt?: Date | null;
  deliveredAt?: Date | null;
  deliveryDurationMin?: number | null;
};

export const MG_ORDER_FIELDS = {
  orderId: 1,
  status: 1,
  deliveryProvider: 1,
  deliveryStatus: 1,
  migrosCourierName: 1,
  placedAt: 1,
  updatedAt: 1,
  shortCode: 1,
  customerName: 1,
  customerPhone: 1,
  address: 1,
  addressDirection: 1,
  town: 1,
  district: 1,
  lat: 1,
  lng: 1,
  customerTotal: 1,
  total: 1,
  paymentName: 1,
  paymentLabel: 1,
  isOnlinePayment: 1,
  note: 1,
  saveGreen: 1,
  contactless: 1,
  ringDoorBell: 1,
  lines: 1,
  migrosStep: 1,
  syncError: 1,
  cancelledAt: 1,
  courier: 1,
  shippedAt: 1,
  deliveredAt: 1,
  deliveryDurationMin: 1,
} as const;

// Migros kuryesi mi götürüyor? (O zaman bizim kuryeler bu siparişe dokunmaz.)
export const isMigrosDelivery = (d: Pick<MgOrderDoc, "deliveryProvider">) => d.deliveryProvider === "MIGROS";

function mapStatus(d: MgOrderDoc): Order["status"] {
  if (d.cancelledAt || d.status === "CANCELLED" || d.migrosStep === "Rejected") return "cancelled";
  if (d.deliveredAt || d.status === "DELIVERED") return "delivered";
  if (d.shippedAt || d.status === "IN_DELIVERY") return "on-the-way";
  // Migros'ta onaylanmamış → panelde "Kabul et" bekler.
  if (!d.migrosStep && (!d.status || d.status === "NEW_PENDING")) return "pending";
  return "preparing";
}

// Online → ödenmiş. Kapıda: TICKET_ON_DELIVERY yemek kartı, *CARD* kart, kalan nakit.
function mapPayment(d: MgOrderDoc): Order["payment"] {
  if (d.isOnlinePayment) return { method: "online", prepaid: true };
  const name = (d.paymentName ?? "").toUpperCase();
  const label = (d.paymentLabel ?? "").toLocaleLowerCase("tr");
  let method: PaymentMethod = "cash";
  if (/TICKET|MEAL/.test(name) || /yemek kart/.test(label)) method = "meal_card";
  else if (/CARD/.test(name) || /kredi|kart/.test(label)) method = "card";
  return { method, prepaid: false };
}

function mapItems(d: MgOrderDoc): OrderItem[] {
  return (d.lines ?? []).map((l, i) => {
    const qty = l.quantity || 1;
    const total = l.total ?? 0;
    const opts = (l.options ?? [])
      .map((o) => (o.name?.trim() ? (o.excluded ? `${o.name.trim()} olmasın` : o.name.trim()) : null))
      .filter((s): s is string => !!s);
    const note = l.note?.trim();
    return {
      product: {
        id: `mg-${l.productId ?? i}`,
        name: l.name ?? "",
        price: Math.round((total / qty) * 100) / 100,
        category: "kebap" as ProductCategory,
        available: true,
      },
      quantity: qty,
      totalPrice: total,
      ...(opts.length ? { options: opts } : {}),
      ...(note ? { note } : {}),
    };
  });
}

function notes(d: MgOrderDoc): string | undefined {
  const parts = [
    d.note?.trim(),
    d.ringDoorBell === false ? "Zili çalmayın" : null,
    d.contactless ? "Temassız teslimat" : null,
    d.saveGreen ? "Plastik çatal-bıçak istemiyor" : null,
    d.deliveryProvider === "MIGROS"
      ? `Migros kuryesi götürecek${d.migrosCourierName ? ` (${d.migrosCourierName})` : ""}`
      : null,
    d.syncError ? `⚠ Migros'a iletilemedi — ${d.syncError}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : undefined;
}

export function mgDocToOrder(d: MgOrderDoc): Order {
  const placed = d.placedAt ? new Date(d.placedAt) : new Date(0);
  const total = d.customerTotal ?? d.total ?? 0;
  const code = String(d.orderId);
  const geo = typeof d.lat === "number" && typeof d.lng === "number" && d.lat !== 0 ? { lat: d.lat, lng: d.lng } : undefined;
  return {
    id: `mg-${d.orderId}`,
    orderNumber: d.orderId,
    orderCode: d.shortCode || code,
    items: mapItems(d),
    customer: {
      name: d.customerName?.trim() || "Migros müşterisi",
      phone: d.customerPhone ?? "",
      address: d.address?.trim() || "Adres bilgisi yok",
      ...(d.addressDirection?.trim() ? { addressDetail: `Tarif: ${d.addressDirection.trim()}` } : {}),
      ...(d.district || d.town ? { district: [d.district, d.town].filter(Boolean).join(", ") } : {}),
      ...(geo ? { geo } : {}),
    },
    payment: mapPayment(d),
    status: mapStatus(d),
    notes: notes(d),
    subtotal: total,
    deliveryFee: 0,
    total,
    source: "migros",
    ...(isMigrosDelivery(d) ? { platformDelivery: true } : {}),
    externalRef: code,
    courier: d.courier ?? (isMigrosDelivery(d) ? `Migros${d.migrosCourierName ? ` · ${d.migrosCourierName}` : ""}` : undefined),
    ...(d.deliveredAt ? { deliveredAt: new Date(d.deliveredAt) } : {}),
    ...(d.deliveryDurationMin != null ? { deliveryDurationMin: d.deliveryDurationMin } : {}),
    createdAt: placed,
    updatedAt: d.updatedAt ? new Date(d.updatedAt) : placed,
  };
}
