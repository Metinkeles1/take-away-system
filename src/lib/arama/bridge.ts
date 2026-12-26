import "server-only";
import { getCustomerOpenAccounts } from "@/actions/orders";
import { normalizeCustomerAddresses, pickDefaultAddress } from "@/lib/customers/addresses";
import { phoneMatchRegex } from "@/lib/customers/geoByPhone";
import { findCustomerByPhone } from "@/lib/customers/recordAddress";
import OrderModel from "@/models/Order";
import type { CallerInfo } from "./types";

// SUNUCU KÖPRÜSÜ: modülün panelin müşteri ve sipariş verisine dokunduğu tek yer.
// Yalnızca okur. Modül başka projeye taşınırsa sadece bu dosya yeniden yazılır.

interface OrderLean {
  createdAt: Date;
  total: number;
  items: { quantity: number; product: { name: string } }[];
}

const isPhoneLike = (s: string) => /^[\d\s+().-]*$/.test(s);

export async function lookupCaller(phone: string): Promise<CallerInfo> {
  const rx = phoneMatchRegex(phone);
  const [doc, order, open] = await Promise.all([
    findCustomerByPhone(phone),
    rx
      ? OrderModel.findOne({ "customer.phone": rx, status: { $ne: "cancelled" } })
          .sort({ createdAt: -1 })
          .select("createdAt total items.quantity items.product.name")
          .lean<OrderLean>()
      : null,
    getCustomerOpenAccounts(phone).catch(() => null),
  ]);

  const book = doc
    ? normalizeCustomerAddresses(doc as unknown as Parameters<typeof normalizeCustomerAddresses>[0])
    : null;
  const def = book ? pickDefaultAddress(book.addresses, book.defaultAddressId) : undefined;
  const name = String(doc?.name ?? "").trim();

  return {
    known: !!doc,
    name: isPhoneLike(name) ? "" : name,
    address: def?.address ?? "",
    addressDetail: def?.addressDetail ?? "",
    addressId: def?.id,
    orderCount: Number(doc?.orderCount ?? 0),
    lastOrder: order
      ? {
          at: new Date(order.createdAt).toISOString(),
          summary: order.items.map((i) => `${i.quantity} ${i.product.name}`).join(", "),
          total: order.total,
        }
      : null,
    openAccountTotal: open?.total ?? 0,
  };
}
