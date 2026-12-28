"use server";

// Komuta › Performans › Takip: seçilen dönemde teslim edilip konumu pinlenmemiş
// siparişler ve o dönemde açılan açık hesaplar. Yalnız kendi siparişlerimiz —
// pazaryerlerinde konum platformdan gelir, açık hesap da yoktur.

import { connectDB } from "@/lib/mongodb";
import OrderModel from "@/models/Order";
import { geoForCustomer, getAddressBook } from "@/lib/customers/geoByPhone";
import { periodWindows, type DashboardPeriod } from "@/lib/dashboardPeriods";
import { courierKey, titleCaseTr } from "@/lib/performanceNames";
import type { CustomerInfo, OrderSource } from "@/types";

export interface FollowUpOrder {
  id: string;
  orderNumber: number;
  customerName: string;
  address: string;
  courier: string | null;
  createdAt: string;
}

export interface OpenedAccount extends FollowUpOrder {
  total: number;
  remaining: number; // 0 → sonradan tamamı tahsil edildi
}

export interface KomutaFollowUp {
  deliveredCount: number;
  unpinned: FollowUpOrder[];
  unpinnedByCourier: { name: string; unpinned: number; delivered: number }[];
  openAccounts: OpenedAccount[];
  openedTotal: number;
  remainingTotal: number;
}

interface Row {
  id: string;
  orderNumber: number;
  customer: CustomerInfo;
  courier?: string | null;
  status: string;
  total: number;
  paymentStatus?: string;
  payments?: { amount?: number }[];
  createdAt: Date;
}

const PLATFORMS: OrderSource[] = ["trendyol", "yemeksepeti", "migros", "getir"];

export async function getKomutaFollowUp(
  period: DashboardPeriod = "day",
  offset = 0,
): Promise<KomutaFollowUp> {
  const { start, end } = periodWindows(period, offset);
  await connectDB();

  const docs = await OrderModel.find({
    createdAt: { $gte: new Date(start), $lt: new Date(end) },
    status: { $ne: "cancelled" },
    source: { $nin: PLATFORMS },
  })
    .select("id orderNumber customer courier status total paymentStatus payments.amount createdAt")
    .sort({ createdAt: -1 })
    .lean<Row[]>();

  const toRow = (o: Row): FollowUpOrder => ({
    id: o.id,
    orderNumber: o.orderNumber,
    customerName: o.customer.name,
    address: [o.customer.address, o.customer.addressDetail, o.customer.district].filter(Boolean).join(", "),
    courier: o.courier?.trim() ? titleCaseTr(o.courier.trim()) : null,
    createdAt: new Date(o.createdAt).toISOString(),
  });

  // Adresin pini önceden kayıtlıysa kuryenin tekrar pinlemesi gerekmez (kurye
  // ekranı da pini oradan okur) → eksik sayılmaz. Sonradan pinlenen de düşer.
  const delivered = docs.filter((o) => o.status === "delivered");
  const missing = delivered.filter((o) => !o.customer.geo);
  const book = await getAddressBook([...new Set(missing.map((o) => o.customer.phone))]);
  const unpinned = missing.filter((o) => !geoForCustomer(book, o.customer));

  const couriers = new Map<string, { name: string; unpinned: number; delivered: number }>();
  const missingIds = new Set(unpinned.map((o) => o.id));
  for (const o of delivered) {
    const name = o.courier?.trim() ?? "";
    const key = courierKey(name);
    const c = couriers.get(key) ?? { name: name ? titleCaseTr(name) : "Kurye adı yok", unpinned: 0, delivered: 0 };
    c.delivered++;
    if (missingIds.has(o.id)) c.unpinned++;
    couriers.set(key, c);
  }

  // Açık hesap kökenli sipariş: hâlâ açık ya da tahsilat kaydı var (gün sonuyla aynı kural).
  const openAccounts = docs
    .filter((o) => o.paymentStatus === "open" || (o.payments?.length ?? 0) > 0)
    .map((o) => {
      const paid = (o.payments ?? []).reduce((s, p) => s + (p.amount ?? 0), 0);
      return {
        ...toRow(o),
        total: o.total,
        remaining: o.paymentStatus === "open" ? Math.max(0, o.total - paid) : 0,
      };
    });

  return {
    deliveredCount: delivered.length,
    unpinned: unpinned.map(toRow),
    unpinnedByCourier: [...couriers.values()]
      .filter((c) => c.unpinned > 0)
      .sort((a, b) => b.unpinned - a.unpinned),
    openAccounts,
    openedTotal: openAccounts.reduce((s, o) => s + o.total, 0),
    remainingTotal: openAccounts.reduce((s, o) => s + o.remaining, 0),
  };
}
