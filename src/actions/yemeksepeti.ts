"use server";

import { connectDB } from "@/lib/mongodb";
import YemeksepetiOrderModel from "@/models/YemeksepetiOrder";
import YemeksepetiCaptureModel from "@/models/YemeksepetiCapture";
import {
  isAutoDispatchEnabled,
  setAutoDispatchEnabled,
  readAutoAccept,
  writeAutoAccept,
  listDispatchLogs,
  type DispatchLogRow,
} from "@/lib/yemeksepeti/dispatch";
import { ysFeeRatio, ysMoney, type YsMoney } from "@/lib/yemeksepeti/money";
import { heartbeatAlert, readHeartbeat, type YsAlert, type YsHeartbeat } from "@/lib/yemeksepeti/heartbeat";
import { readBillingReport, type BillingReport } from "@/lib/yemeksepeti/billing";

export type YemeksepetiBridgeStatus = {
  configured: boolean; // sunucuda bağlantı anahtarı tanımlı mı
  orderCount: number;
  lastDataAt: string | null; // eklentiden en son veri ne zaman geldi
  heartbeat: YsHeartbeat | null; // eklentinin son yaşam sinyali
  alert: YsAlert | null; // sinyal kesildiyse / liste gelmiyorsa
  billing: BillingReport | null; // hakediş otomatik çekme — eklentinin son raporu (v0.8)
};

// Ayarlar kartı için: eklenti çalışıyor mu? Sadece okur.
export async function getYemeksepetiBridgeStatus(): Promise<YemeksepetiBridgeStatus> {
  const configured = !!process.env.YEMEKSEPETI_INGEST_TOKEN;
  try {
    await connectDB();
    const [orderCount, lastOrder, lastCapture, billing, heartbeat] = await Promise.all([
      YemeksepetiOrderModel.estimatedDocumentCount(),
      YemeksepetiOrderModel.findOne({}, { lastSeenAt: 1 }).sort({ lastSeenAt: -1 }).lean(),
      YemeksepetiCaptureModel.findOne({}, { createdAt: 1 }).sort({ createdAt: -1 }).lean(),
      readBillingReport().catch(() => null),
      readHeartbeat(),
    ]);
    const times = [lastOrder?.lastSeenAt, lastCapture?.createdAt]
      .filter((d): d is Date => d instanceof Date)
      .map((d) => d.getTime());
    return {
      configured,
      orderCount,
      lastDataAt: times.length ? new Date(Math.max(...times)).toISOString() : null,
      heartbeat,
      alert: heartbeatAlert(heartbeat),
      billing,
    };
  } catch (err) {
    console.warn("[yemeksepeti status]", err);
    return { configured, orderCount: 0, lastDataAt: null, heartbeat: null, alert: null, billing: null };
  }
}

// Her sayfanın üstündeki "Yemeksepeti siparişleri gelmiyor" uyarısı.
export async function getYemeksepetiAlert(): Promise<YsAlert | null> {
  try {
    return heartbeatAlert(await readHeartbeat());
  } catch (err) {
    console.warn("[yemeksepeti alert]", err);
    return null;
  }
}

// ─── Otomatik "yola çıktı" kayıtları (Ayarlar → Yemeksepeti Köprüsü) ─────────

export async function getYemeksepetiDispatchState(): Promise<{
  enabled: boolean;
  accept: { on: boolean; minutes: number };
  logs: DispatchLogRow[];
}> {
  try {
    const [enabled, accept, logs] = await Promise.all([
      isAutoDispatchEnabled(),
      readAutoAccept(),
      listDispatchLogs(60),
    ]);
    return { enabled, accept: { on: accept.on, minutes: accept.minutes }, logs };
  } catch (err) {
    console.warn("[yemeksepeti dispatch logs]", err);
    return { enabled: true, accept: { on: false, minutes: 0 }, logs: [] };
  }
}

export async function setYemeksepetiAutoAccept(patch: { on?: boolean; minutes?: number }): Promise<{ ok: boolean }> {
  try {
    await writeAutoAccept(patch);
    return { ok: true };
  } catch (err) {
    console.error("[yemeksepeti auto accept]", err);
    return { ok: false };
  }
}

export async function setYemeksepetiAutoDispatch(on: boolean): Promise<{ ok: boolean }> {
  try {
    await setAutoDispatchEnabled(on);
    return { ok: true };
  } catch (err) {
    console.error("[yemeksepeti auto dispatch]", err);
    return { ok: false };
  }
}

// ─── Sipariş detayı (para kırılımı) — gün sonu / Komuta / sipariş listesi ────
export type YemeksepetiOrderDetail = {
  orderId: string;
  shortCode: string | null;
  status: string; // bizim dilimizde: Teslim edildi / Yolda / İptal ...
  placedAt: number | null;
  deliveredAt: number | null;
  durationMin: number | null;
  courier: string | null;
  customerName: string;
  phone: string | null;
  address: string | null;
  district: string | null;
  note: string | null;
  paymentLabel: string;
  lines: { name: string; quantity: number; total: number; options: string[] }[];
  money: YsMoney;
  billingStatus: string | null; // NOT_PAID | PAID ...
  detailFetched: boolean; // fatura kırılımı geldi mi
};

const YS_PAY_LABEL: Record<string, string> = {
  online: "Online kart",
  cash: "Kapıda nakit",
  card: "Kapıda kart",
  meal_card: "Kapıda yemek kartı",
};

export async function getYemeksepetiOrderDetail(orderId: string): Promise<YemeksepetiOrderDetail | null> {
  if (typeof orderId !== "string" || !/^[\w-]{3,40}$/.test(orderId)) return null;
  try {
    await connectDB();
    const [d, ratio] = await Promise.all([
      YemeksepetiOrderModel.findOne({ orderId }).lean(),
      ysFeeRatio(),
    ]);
    if (!d) return null;
    const money = ysMoney(d, ratio);
    const src = d.lines?.length ? d.lines : (d.liveLines ?? []);
    const a = d.address;
    const street = [a?.street, a?.building ? `No:${a.building}` : "", a?.buildingName].filter(Boolean).join(" ");
    const status = money.cancelled
      ? "İptal"
      : d.deliveredAt || d.status === "PICKED_UP" || d.status === "DELIVERED"
        ? "Teslim edildi"
        : d.shippedAt || d.dispatchedAt
          ? "Yolda"
          : d.liveState === "NEW"
            ? "Yeni"
            : "Hazırlanıyor";
    return {
      orderId: d.orderId,
      shortCode: d.shortCode ?? null,
      status,
      placedAt: d.placedAt ? new Date(d.placedAt).getTime() : null,
      deliveredAt: d.deliveredAt ? new Date(d.deliveredAt).getTime() : null,
      durationMin: d.deliveryDurationMin ?? null,
      courier: d.courier ?? null,
      customerName: d.customerName?.trim() || "Yemeksepeti müşterisi",
      phone: d.customerPhone ?? null,
      address: street || a?.info || null,
      district: [a?.area, d.district].filter(Boolean).join(", ") || null,
      note: (d.comment ?? "").replace(d.paymentLabel ?? "\u0000", "").trim() || null,
      paymentLabel: d.paymentLabel || YS_PAY_LABEL[money.method],
      lines: src.map((l) => ({
        name: l.name ?? "",
        quantity: l.quantity ?? 1,
        total: (l.unitPrice ?? 0) * (l.quantity ?? 1),
        options: (l.options ?? []).map((o) => o.name ?? "").filter(Boolean),
      })),
      money,
      billingStatus: d.billingStatus ?? null,
      detailFetched: !!d.detailFetchedAt,
    };
  } catch (err) {
    console.warn("[yemeksepeti detail]", err);
    return null;
  }
}
