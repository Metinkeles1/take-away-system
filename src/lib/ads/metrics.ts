import { isoPlusDays } from "@/lib/datetime";
import type { AdDay, AdEffect, AdTotals, AdTrendPoint, AdWeek } from "./types";

// Reklam hesapları — saf fonksiyonlar, veritabanı yok.

const ACTIVE_DAY_COST = 10; // bir gün en az bu kadar harcandıysa "reklam vardı"
const MIN_WEEKS = 3; // kıyas için her iki taraftan en az bu kadar hafta

export function totals(days: AdDay[]): AdTotals {
  const sum = (k: "cost" | "impressions" | "clicks" | "calls" | "interactions" | "orders" | "newCustomers") =>
    days.reduce((s, d) => s + d[k], 0);
  const cost = sum("cost");
  const calls = sum("calls");
  return {
    cost,
    impressions: sum("impressions"),
    interactions: sum("interactions"),
    adDays: days.filter((d) => d.cost >= 1).length,
    clicks: sum("clicks"),
    calls,
    orders: sum("orders"),
    newCustomers: sum("newCustomers"),
    callCost: calls > 0 ? cost / calls : null,
  };
}

/** O günün haftasının pazartesisi. */
export function mondayOf(iso: string): string {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0 = pazar
  return isoPlusDays(iso, -((day + 6) % 7));
}

/** 30 güne kadar günlük, daha uzunu haftalık seri. */
export function trendOf(days: AdDay[]): { unit: "day" | "week"; points: AdTrendPoint[] } {
  const unit = days.length <= 30 ? "day" : "week";
  const points = new Map<string, AdTrendPoint>();
  for (const d of days) {
    const start = unit === "day" ? d.date : mondayOf(d.date);
    const p = points.get(start) ?? { start, cost: 0, clicks: 0, calls: 0 };
    p.cost += d.cost;
    p.clicks += d.clicks;
    p.calls += d.calls;
    points.set(start, p);
  }
  return { unit, points: [...points.values()] };
}

/** Yalnız 7 günü de elde olan haftalar (yarım hafta düşüş gibi görünmesin). */
export function fullWeeks(days: AdDay[]): AdWeek[] {
  const byWeek = new Map<string, AdDay[]>();
  for (const d of days) {
    const k = mondayOf(d.date);
    byWeek.set(k, [...(byWeek.get(k) ?? []), d]);
  }
  return [...byWeek.entries()]
    .filter(([, list]) => list.length === 7)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([start, list]) => {
      const active = list.filter((d) => d.cost >= ACTIVE_DAY_COST).length;
      const t = totals(list);
      return {
        start,
        cost: t.cost,
        orders: t.orders,
        newCustomers: t.newCustomers,
        kind: active >= 5 ? "on" : active <= 1 ? "off" : "mixed",
      };
    });
}

const mean = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);
const variance = (v: number[]) => {
  const m = mean(v);
  return v.length > 1 ? v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1) : 0;
};

/**
 * Reklamlı haftalar ↔ reklamsız haftalar. Fark, haftaların kendi doğal
 * oynamasının içinde kalıyorsa "etki görünmüyor" denir (yaklaşık %95 güven).
 */
export function adEffect(weeks: AdWeek[]): AdEffect {
  const on = weeks.filter((w) => w.kind === "on");
  const off = weeks.filter((w) => w.kind === "off");
  const onO = on.map((w) => w.orders);
  const offO = off.map((w) => w.orders);
  const extra = mean(onO) - mean(offO);
  const onCost = mean(on.map((w) => w.cost));
  const enough = on.length >= MIN_WEEKS && off.length >= MIN_WEEKS;
  const noise = enough
    ? 2 * Math.sqrt(variance(onO) / on.length + variance(offO) / off.length)
    : Infinity;
  const verdict = !enough
    ? "insufficient"
    : extra > noise
      ? "positive"
      : extra < -noise
        ? "negative"
        : "none";
  return {
    onWeeks: on.length,
    offWeeks: off.length,
    onOrders: mean(onO),
    offOrders: mean(offO),
    onNew: mean(on.map((w) => w.newCustomers)),
    offNew: mean(off.map((w) => w.newCustomers)),
    onCost,
    extraOrders: extra,
    costPerExtra: verdict === "positive" ? onCost / extra : null,
    verdict,
  };
}

/** Dükkan bu saatte açık mı? Kapanış gece yarısını geçebilir (ör. 11 → 2). */
export function isOpenHour(hour: number, open: number, close: number): boolean {
  if (open === close) return true;
  return open < close ? hour >= open && hour < close : hour >= open || hour < close;
}
