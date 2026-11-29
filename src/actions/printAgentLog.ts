"use server";

import { connectDB } from "@/lib/mongodb";
import TrendyolAutoJobModel from "@/models/TrendyolAutoJob";
import TrendyolOrderModel from "@/models/TrendyolOrder";
import { listPrintAgentDevices, readPrintAgentConfig } from "@/lib/printAgent/agent";
import { getTrendyolAccounts } from "@/lib/integrations/trendyol/accounts";
import { istanbulDayStart, istanbulDayStartDaysAgo } from "@/lib/datetime";

// Kasa programının işlem geçmişi (Ayarlar > Trendyol Otomatik Kabul > Geçmiş):
// her sipariş için kaç saniyede kabul edildi / fişi basıldı, hata var mı, ve
// arşivde olup programın hiç işlemediği Trendyol siparişleri ("işlenmedi").

export type PrintLogKind = "order" | "yemeksepeti" | "panel" | "station" | "test" | "missing";

export type PrintLogRow = {
  id: string;
  kind: PrintLogKind;
  orderNumber: string | null;
  accountName: string | null;
  at: string; // sipariş geliş anı (yoksa kuyruğa giriş)
  acceptSec: number | null; // Trendyol: geliş → otomatik kabul
  acceptOk: boolean | null;
  acceptAttempts: number;
  acceptError: string | null;
  // Trendyol: geliş → fiş; diğerleri: fiş istendi → basıldı.
  printSec: number | null;
  printed: boolean;
  printQueued: boolean;
  printedBy: string | null;
  printAttempts: number;
  printError: string | null;
  status: string | null; // işlenmedi satırında Trendyol'daki son durum
};

export type PrintLogSummary = {
  trendyol: number;
  avgAcceptSec: number | null;
  maxAcceptSec: number | null;
  slow: number; // 30 sn'den geç kabul/fiş
  failed: number; // kabul ya da fiş hatası / basılmadı
  missing: number;
  yemeksepeti: number;
};

export type PrintLog = { rows: PrintLogRow[]; summary: PrintLogSummary; since: string };

const SLOW_SEC = 30;
// Yeni gelen sipariş henüz işlenmemiş olabilir: bu kadar eskiyse "işlenmedi".
const MISSING_GRACE_MS = 3 * 60_000;

const secs = (from?: Date | null, to?: Date | null) =>
  from && to ? Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000)) : null;

export async function getPrintAgentLog(range: "today" | "week" = "today"): Promise<PrintLog> {
  await connectDB();
  const since = range === "today" ? istanbulDayStart() : istanbulDayStartDaysAgo(6);
  const [cfg, devices, jobs, accounts] = await Promise.all([
    readPrintAgentConfig(),
    listPrintAgentDevices(),
    TrendyolAutoJobModel.find({ createdAt: { $gte: since } })
      .sort({ createdAt: -1 })
      .limit(400)
      .lean(),
    getTrendyolAccounts().catch(() => []),
  ]);
  const hostOf = new Map(devices.map((d) => [d.deviceId, d.host || "Bilgisayar"]));

  const rows: PrintLogRow[] = jobs.map((j) => {
    const kind = ((j.kind as PrintLogKind) ?? "order") as PrintLogKind;
    const base = kind === "order" ? (j.packageCreatedAt ?? j.createdAt) : (j.printQueuedAt ?? j.createdAt);
    return {
      id: j.packageId,
      kind,
      orderNumber: j.orderNumber ?? null,
      accountName: j.accountName ?? null,
      at: new Date(j.packageCreatedAt ?? j.createdAt ?? Date.now()).toISOString(),
      acceptSec: kind === "order" ? secs(j.packageCreatedAt, j.acceptedAt) : null,
      acceptOk: typeof j.acceptOk === "boolean" ? j.acceptOk : null,
      acceptAttempts: j.acceptAttempts ?? 0,
      acceptError: j.acceptError ?? null,
      printSec: secs(base, j.printedAt),
      printed: !!j.printedAt,
      printQueued: !!j.printQueuedAt,
      printedBy: j.printedBy ? (hostOf.get(j.printedBy) ?? "Silinmiş bilgisayar") : null,
      printAttempts: j.printAttempts ?? 0,
      printError: j.printError ?? null,
      status: null,
    };
  });

  // Arşivde olup programın hiç görmediği Trendyol siparişleri. Program açılmadan
  // (enabledAt) önceki siparişler sayılmaz.
  const enabledAt = cfg ? new Date(cfg.enabledAt) : new Date();
  const missFrom = new Date(Math.max(since.getTime(), enabledAt.getTime()));
  const seen = new Set(rows.filter((r) => r.kind === "order").map((r) => r.id));
  const nameOf = new Map(accounts.map((a) => [String(a.supplierId), a.name]));
  const archived = await TrendyolOrderModel.find({
    packageCreationDate: { $gte: missFrom, $lte: new Date(Date.now() - MISSING_GRACE_MS) },
  })
    .select("orderNumber packageId packageStatus packageCreationDate supplierId")
    .lean();
  for (const o of archived) {
    if (!o.packageId || seen.has(String(o.packageId))) continue;
    rows.push({
      id: `missing-${o.packageId}`,
      kind: "missing",
      orderNumber: o.orderNumber ?? null,
      accountName: o.supplierId ? (nameOf.get(String(o.supplierId)) ?? null) : null,
      at: new Date(o.packageCreationDate!).toISOString(),
      acceptSec: null,
      acceptOk: null,
      acceptAttempts: 0,
      acceptError: null,
      printSec: null,
      printed: false,
      printQueued: false,
      printedBy: null,
      printAttempts: 0,
      printError: null,
      status: o.packageStatus || null,
    });
  }
  rows.sort((a, b) => b.at.localeCompare(a.at));

  const ty = rows.filter((r) => r.kind === "order");
  const acc = ty.map((r) => r.acceptSec).filter((n): n is number => n !== null);
  const summary: PrintLogSummary = {
    trendyol: ty.length,
    avgAcceptSec: acc.length ? Math.round(acc.reduce((s, n) => s + n, 0) / acc.length) : null,
    maxAcceptSec: acc.length ? Math.max(...acc) : null,
    slow: rows.filter((r) => (r.acceptSec ?? 0) > SLOW_SEC || (r.printSec ?? 0) > SLOW_SEC).length,
    failed: rows.filter(
      (r) => r.kind !== "missing" && (r.acceptOk === false || !!r.printError || (r.printQueued && !r.printed)),
    ).length,
    missing: rows.filter((r) => r.kind === "missing").length,
    yemeksepeti: rows.filter((r) => r.kind === "yemeksepeti").length,
  };
  return { rows, summary, since: since.toISOString() };
}
