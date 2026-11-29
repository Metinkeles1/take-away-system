import "server-only";

// Migros siparişlerinin sunucu mantığı: webhook'tan gelen veriyi kaydetme ve
// bizim adımlarımızı (kabul → hazırlandı → yola çıktı → teslim) Migros'a iletme.

import { connectDB } from "@/lib/mongodb";
import MigrosOrderModel from "@/models/MigrosOrder";
import SettingModel from "@/models/Setting";
import { notifyOrdersChanged } from "@/lib/pusher/server";
import { updateMigrosOrderStatus, type MigrosStep } from "./client";

export const MIGROS_AUTO_ACCEPT_KEY = "migrosAutoAccept";

// ─── Webhook gövdeleri ──────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const penny = (v: unknown): number => (num(obj(v).amountAsPenny) ?? 0) / 100;
// İptal webhook'u PascalCase (OrderId), diğerleri camelCase geliyor → ikisini de oku.
const pick = (o: Obj, key: string): unknown => o[key] ?? o[key[0].toUpperCase() + key.slice(1)];

type Line = { productId?: string; name: string; quantity: number; total: number; note: string; options?: Opt[] };
type Opt = { name: string; price: number; excluded: boolean };

// Opsiyonlar iç içe olabilir (subOptions) → düz listeye çevir, fiyatları topla.
function flattenOptions(list: unknown, out: Opt[] = []): Opt[] {
  if (!Array.isArray(list)) return out;
  for (const raw of list) {
    const o = obj(raw);
    const name = str(o.itemNames) ?? str(o.headerName) ?? "";
    const qty = num(o.quantity) ?? 0;
    const excluded = o.excluded === true || o.optionType === "INGREDIENT";
    const price = (num(o.primaryDiscountedPrice) ?? num(o.primaryPrice) ?? 0) / 100;
    if (name) out.push({ name: qty > 1 ? `${qty}× ${name}` : name, price: excluded ? 0 : price, excluded });
    flattenOptions(o.subOptions, out);
  }
  return out;
}

function parseLines(items: unknown): Line[] {
  if (!Array.isArray(items)) return [];
  return items.map((raw) => {
    const it = obj(raw);
    const options = flattenOptions(it.options);
    // price = ürün fiyatı × adet (opsiyonlar hariç); opsiyonlar ayrıca eklenir.
    const total = (num(it.price) ?? 0) / 100 + options.reduce((s, o) => s + o.price, 0);
    return {
      productId: it.productId != null ? String(it.productId) : undefined,
      name: str(it.name) ?? "",
      quantity: num(it.amount) ?? 1,
      total: Math.round(total * 100) / 100,
      note: str(it.note) ?? "",
      ...(options.length ? { options } : {}),
    };
  });
}

// "5050542356" → "05050542356" (diğer kanallarla aynı biçim).
function normalizePhone(p?: string): string | undefined {
  if (!p) return undefined;
  const d = p.replace(/\D/g, "");
  if (d.length === 10) return `0${d}`;
  if (d.length === 12 && d.startsWith("90")) return `0${d.slice(2)}`;
  return d || undefined;
}

export async function ingestMigrosOrderCreated(body: unknown): Promise<{ orderId: number; isNew: boolean }> {
  const o = obj(body);
  const orderId = num(o.id);
  const store = obj(o.store);
  const storeId = num(store.id);
  if (!orderId || !storeId) throw new Error("orderId/storeId yok");

  const customer = obj(o.customer);
  const addr = obj(customer.deliveryAddress);
  const geo = obj(addr.geoLocation);
  const prices = obj(o.prices);
  const pay = obj(obj(o.payment).type);
  const ext = obj(o.extendedProperties);
  const total = penny(prices.total);
  const createdMs = num(obj(o.log).createdAsMs);

  await connectDB();
  const fields = {
    storeId,
    storeName: str(store.name),
    userId: num(customer.id),
    status: str(o.status) ?? "NEW_PENDING",
    deliveryProvider: str(o.deliveryProvider)?.toUpperCase(),
    placedAt: createdMs ? new Date(createdMs) : new Date(),
    shortCode: str(ext.shortCode),
    description: str(o.description),
    customerName: str(customer.fullName) ?? [str(customer.firstName), str(customer.lastName)].filter(Boolean).join(" "),
    customerPhone: normalizePhone(str(customer.phoneNumber)),
    address: str(addr.detail),
    addressDirection: str(addr.direction),
    city: str(obj(addr.city).name),
    town: str(obj(addr.town).name),
    district: str(obj(addr.district).name),
    lat: num(geo.latitude),
    lng: num(geo.longitude),
    total,
    customerTotal: prices.discounted ? penny(prices.discounted) : total,
    restaurantDiscount: prices.restaurantDiscounted ? Math.max(0, total - penny(prices.restaurantDiscounted)) : 0,
    migrosDiscount: prices.migrosDiscounted ? Math.max(0, total - penny(prices.migrosDiscounted)) : 0,
    paymentName: str(pay.name),
    paymentLabel: str(pay.description),
    isOnlinePayment: pay.isOnlinePayment === true,
    note: str(ext.orderNote),
    saveGreen: ext.saveGreen === true,
    contactless: ext.contactlessDelivery === true,
    ringDoorBell: ext.ringDoorBell !== false,
    lines: parseLines(o.items),
    raw: body,
  };
  // Migros aynı siparişi 3 kez deneyebilir → tek kayıt; bizim akış alanlarına dokunma.
  const res = await MigrosOrderModel.updateOne({ orderId }, { $set: fields }, { upsert: true });
  const isNew = res.upsertedCount > 0;
  await notifyOrdersChanged(isNew ? "migros-new" : "migros-updated").catch(() => {});
  return { orderId, isNew };
}

export async function ingestMigrosOrderCancelled(body: unknown): Promise<number> {
  const o = obj(body);
  const orderId = num(pick(o, "orderId"));
  if (!orderId) throw new Error("orderId yok");
  await connectDB();
  await MigrosOrderModel.updateOne(
    { orderId, cancelledAt: { $exists: false } },
    { $set: { cancelledAt: new Date(), cancelledBy: "migros", status: "CANCELLED" } },
  );
  await notifyOrdersChanged("migros-cancelled").catch(() => {});
  return orderId;
}

export async function ingestMigrosDeliveryStatus(body: unknown): Promise<number> {
  const o = obj(body);
  const orderId = num(pick(o, "orderId"));
  if (!orderId) throw new Error("orderId yok");
  const deliveryStatus = str(pick(o, "deliveryStatus"));
  const status = str(pick(o, "status"));
  const courierName = str(pick(o, "courierName"));
  const provider = str(pick(o, "deliveryProvider"))?.toUpperCase();
  const cancelled = pick(o, "isCancelled") === true;
  const now = new Date();

  await connectDB();
  const doc = await MigrosOrderModel.findOne({ orderId }).select({ placedAt: 1, deliveredAt: 1 }).lean();
  const set: Record<string, unknown> = {
    ...(deliveryStatus ? { deliveryStatus } : {}),
    ...(status ? { status } : {}),
    ...(courierName ? { migrosCourierName: courierName } : {}),
    ...(provider ? { deliveryProvider: provider } : {}),
  };
  if (deliveryStatus === "IN_DELIVERY") set.shippedAt = now;
  // Migros kuryesi teslim etti → bizim listeden de düşsün, süre kaydedilsin.
  if (deliveryStatus === "DELIVERED" && doc && !doc.deliveredAt) {
    set.deliveredAt = now;
    if (doc.placedAt) set.deliveryDurationMin = Math.round(((now.getTime() - new Date(doc.placedAt).getTime()) / 60000) * 10) / 10;
  }
  if (cancelled) {
    set.cancelledAt = now;
    set.cancelledBy = "migros";
  }
  if (Object.keys(set).length) await MigrosOrderModel.updateOne({ orderId }, { $set: set });
  await notifyOrdersChanged("migros-delivery").catch(() => {});
  return orderId;
}

// ─── Migros'a adım iletme ───────────────────────────────────────────────────

const FLOW: MigrosStep[] = ["Approved", "Prepared", "Delivery", "Completed"];

// Siparişi Migros'ta hedef adıma kadar ilerletir (arada atlanan adımları da
// sırayla gönderir — Migros ara adımı atlamaya izin vermiyor). Migros kuryesi
// götürüyorsa yola çıktı/teslim Migros'un işidir: en fazla "Prepared" gönderilir.
export async function advanceMigrosOrder(
  orderId: number,
  target: Exclude<MigrosStep, "Rejected">,
  by?: string,
): Promise<{ ok: boolean; error?: string }> {
  await connectDB();
  const doc = await MigrosOrderModel.findOne({ orderId })
    .select({ storeId: 1, migrosStep: 1, deliveryProvider: 1, cancelledAt: 1 })
    .lean();
  if (!doc) return { ok: false, error: "Sipariş bulunamadı" };
  if (doc.cancelledAt) return { ok: false, error: "Sipariş iptal edilmiş" };

  let limit = FLOW.indexOf(target);
  if (doc.deliveryProvider === "MIGROS") limit = Math.min(limit, FLOW.indexOf("Prepared"));
  let cur = doc.migrosStep ? FLOW.indexOf(doc.migrosStep as MigrosStep) : -1;

  while (cur < limit) {
    const step = FLOW[cur + 1];
    const res = await updateMigrosOrderStatus({ orderId, storeId: doc.storeId, status: step });
    if (!res.ok) {
      await MigrosOrderModel.updateOne(
        { orderId },
        { $set: { syncError: `${STEP_LABEL[step]}: ${res.error}`, syncErrorAt: new Date() } },
      );
      return { ok: false, error: res.error };
    }
    cur++;
    await MigrosOrderModel.updateOne(
      { orderId },
      {
        $set: {
          migrosStep: step,
          ...(step === "Approved" ? { acceptedAt: new Date(), ...(by ? { acceptedBy: by } : {}) } : {}),
        },
        $unset: { syncError: "", syncErrorAt: "" },
      },
    );
  }
  return { ok: true };
}

export const STEP_LABEL: Record<MigrosStep, string> = {
  Approved: "Kabul",
  Rejected: "Red",
  Prepared: "Hazırlandı",
  Delivery: "Yola çıktı",
  Completed: "Teslim",
};

export async function isMigrosAutoAccept(): Promise<boolean> {
  try {
    await connectDB();
    const doc = await SettingModel.findOne({ key: MIGROS_AUTO_ACCEPT_KEY }).select("value").lean();
    return (doc as { value?: unknown } | null)?.value === true;
  } catch {
    return false;
  }
}
