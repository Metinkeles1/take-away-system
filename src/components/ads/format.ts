import type { AdAction, AdCommandView } from "@/lib/ads/types";

export const TZ = "Europe/Istanbul";

export const num = (n: number, digits = 0) =>
  n.toLocaleString("tr-TR", { maximumFractionDigits: digits });

/** "2026-10-26" → "26 Eki" */
export const dayTR = (iso: string, long = false) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("tr-TR", {
    timeZone: "UTC",
    day: "numeric",
    month: long ? "long" : "short",
  });

export const timeTR = (iso: string) =>
  new Date(iso).toLocaleString("tr-TR", {
    timeZone: TZ,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export const commandText = (c: { action: AdAction; amount?: number }) =>
  c.action === "pause"
    ? "Reklamı durdur"
    : c.action === "enable"
      ? "Reklamı başlat"
      : `Günlük bütçeyi ₺${num(c.amount ?? 0)} yap`;

/** Uygulanmış bir değişikliği eski haline döndüren talimat; gerek yoksa null. */
export function undoOf(c: AdCommandView): { action: AdAction; amount?: number } | null {
  if (c.action === "budget") {
    const amount = Number(c.before);
    return amount > 0 && amount !== c.amount ? { action: "budget", amount } : null;
  }
  const target = c.action === "pause" ? "PAUSED" : "ENABLED";
  if (c.before === target) return null; // zaten o durumdaydı
  return { action: c.action === "pause" ? "enable" : "pause" };
}
