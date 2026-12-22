"use client";

import { type GrowthTrend } from "@/lib/dashboard/growth";
import { cn } from "@/lib/utils";

// Kanal renkleri uygulamadaki dille aynı (mavi/turuncu/kırmızı); turuncu ile
// kırmızı yan yana ayırt edilemediği için Yemeksepeti burada pembeye çekildi.
export const PLATFORM_COLOR = { own: "#3b82f6", trendyol: "#ea6a0c", yemeksepeti: "#db2777" } as const;

// Trendyol işletmeleri: rozet rengi kullanılmaz (Gaziantep'in mavisi "Kendi" ile
// karışıyordu). İlk işletme Trendyol turuncusu, sonrakiler sırayla.
const ACCOUNT_COLORS = ["#ea6a0c", "#7c3aed", "#0d9488", "#16a34a"];

/** Kaynak id → sayfanın her yerinde aynı renk. */
export function sourceColors(sources: { id: string; platform: keyof typeof PLATFORM_COLOR }[]) {
  let n = 0;
  return Object.fromEntries(
    sources.map((s) => [
      s.id,
      s.platform === "trendyol" ? ACCOUNT_COLORS[n++ % ACCOUNT_COLORS.length] : PLATFORM_COLOR[s.platform],
    ]),
  ) as Record<string, string>;
}

/** Grafikteki sütunların zaman bilgisi. */
export interface ColumnAxis {
  /** Sütun altı kısa yazı ("15 Ara") ve ipucundaki tam aralık. */
  short: string[];
  full: string[];
  /** Bir sütun kaç hafta. */
  size: number;
}

export const fmtNum = (n: number) =>
  n.toLocaleString("tr-TR", { maximumFractionDigits: n < 10 ? 1 : 0 });
export const fmtTL = (n: number) => `₺${Math.round(n).toLocaleString("tr-TR")}`;
/** Sütun üstü/eksen: 107.537 → "108 bin". */
export const fmtShort = (n: number) =>
  n >= 10_000
    ? `${Math.round(n / 1000)} bin`
    : Math.round(n).toLocaleString("tr-TR");

export type Verdict = "up" | "down" | "flat" | "new";

export function verdictOf(t: GrowthTrend | null, threshold: number): Verdict {
  if (!t || t.pct === null) return "new";
  return t.pct >= threshold ? "up" : t.pct <= -threshold ? "down" : "flat";
}

const VERDICT_TEXT: Record<Verdict, string> = {
  up: "İlerliyor",
  down: "Geriliyor",
  flat: "Sabit",
  new: "Yeni",
};

export const pctText = (pct: number) =>
  `${Math.round(pct) === 0 ? "" : pct < 0 ? "−" : "+"}%${Math.abs(pct).toFixed(0)}`;

export function VerdictChip({ trend, threshold }: { trend: GrowthTrend | null; threshold: number }) {
  const v = verdictOf(trend, threshold);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums",
        v === "up" && "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400",
        v === "down" && "bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-400",
        (v === "flat" || v === "new") && "bg-muted text-muted-foreground",
      )}
    >
      {v === "up" ? "▲ " : v === "down" ? "▼ " : ""}
      {VERDICT_TEXT[v]}
      {trend && trend.pct !== null && ` ${pctText(trend.pct)}`}
    </span>
  );
}

export function Dot({ color }: { color: string }) {
  return <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />;
}

// Kart çerçevesi — geniş ekranda bulunduğu hücreyi doldurur.
export function Panel({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <section className={cn("flex min-h-0 min-w-0 flex-col rounded-xl border bg-card p-4 shadow-xs", className)}>
      {children}
    </section>
  );
}
