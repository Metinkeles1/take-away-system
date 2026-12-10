"use server";

import { connectDB } from "@/lib/mongodb";
import TrendyolAutoJobModel from "@/models/TrendyolAutoJob";
import { MAX_PRINT_ATTEMPTS, PRINT_MAX_AGE_MS } from "@/lib/printAgent/agent";
import { notifyOrdersChanged, notifyPrintAgents } from "@/lib/pusher/server";

// Paneldeki "fiş basılamadı" uyarısı: kasa programının basamadığı ya da hiç
// almadığı fişler (fırın, kasa, Trendyol, Yemeksepeti). Kapatılana kadar görünür.

export type PrintAlert = {
  id: string;
  label: string; // "Fırın · PANEL", "KONAK KEBAP …" gibi
  orderNumber: string | null;
  at: string; // fişin istendiği an
  error: string | null;
  givenUp: boolean; // denemeler bitti / süre doldu → artık kendiliğinden basılmaz
};

// Program fişi bu kadar sürede almadıysa (bilgisayar kapalı / internet yok) uyar.
const STUCK_MS = 90_000;
// Bundan eski uyarılar gösterilmez.
const SHOW_MS = 3 * 60 * 60_000;

export async function getPrintAlerts(): Promise<PrintAlert[]> {
  try {
    await connectDB();
    const now = Date.now();
    const docs = await TrendyolAutoJobModel.find({
      kind: { $ne: "test" },
      createdAt: { $gte: new Date(now - SHOW_MS) },
      printQueuedAt: { $exists: true },
      printedAt: { $exists: false },
      alertDismissedAt: { $exists: false },
      $or: [{ printError: { $exists: true } }, { printQueuedAt: { $lt: new Date(now - STUCK_MS) } }],
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .select("packageId accountName orderNumber printQueuedAt createdAt printError printAttempts")
      .lean();
    return docs.map((d) => ({
      id: d.packageId,
      label: d.accountName ?? "Fiş",
      orderNumber: d.orderNumber ?? null,
      at: new Date(d.printQueuedAt ?? d.createdAt ?? now).toISOString(),
      error: d.printError ?? null,
      givenUp:
        (d.printAttempts ?? 0) >= MAX_PRINT_ATTEMPTS ||
        new Date(d.printQueuedAt ?? 0).getTime() < now - PRINT_MAX_AGE_MS,
    }));
  } catch (err) {
    console.error("[getPrintAlerts]", err);
    return [];
  }
}

// "Tekrar dene": fişi baştan kuyruğa al (denemeler sıfırlanır).
export async function retryPrintAlert(id: string): Promise<{ ok: boolean }> {
  try {
    await connectDB();
    const r = await TrendyolAutoJobModel.updateOne(
      { packageId: String(id), printedAt: { $exists: false } },
      {
        $set: { printQueuedAt: new Date(), printAttempts: 0 },
        $unset: { printError: 1, printLockAt: 1, printLockBy: 1 },
      },
    );
    await notifyPrintAgents();
    await notifyOrdersChanged("print-retry");
    return { ok: r.matchedCount > 0 };
  } catch (err) {
    console.error("[retryPrintAlert]", err);
    return { ok: false };
  }
}

// "Kapat": fiş elle halledildi, uyarı bir daha görünmesin.
export async function dismissPrintAlert(id: string): Promise<{ ok: boolean }> {
  try {
    await connectDB();
    await TrendyolAutoJobModel.updateOne({ packageId: String(id) }, { $set: { alertDismissedAt: new Date() } });
    await notifyOrdersChanged("print-dismiss");
    return { ok: true };
  } catch (err) {
    console.error("[dismissPrintAlert]", err);
    return { ok: false };
  }
}
