import { connectDB } from "@/lib/mongodb";
import AdActionStatModel from "@/models/AdActionStat";
import AdAccountModel from "@/models/AdAccount";
import AdCommandModel from "@/models/AdCommand";
import AdHourlyStatModel from "@/models/AdHourlyStat";
import { isoPlusDays, istanbulDateISO } from "@/lib/datetime";
import { buildAdvice } from "./advice";
import { expireOldCommands, monthCost } from "./commands";
import { adEffect, fullWeeks, mondayOf, totals, trendOf } from "./metrics";
import { getPhoneOrders } from "./panelGate";
import { ALL_DAYS } from "./types";
import type { AdCampaign, AdCommandView, AdDay, AdOverview, AdSettings, BridgeState } from "./types";

// Reklam ekranının tek okuması.

const CALL_CATEGORIES = ["PHONE_CALL_LEAD", "CONTACT"];
const SILENT_MS = 3 * 60 * 60 * 1000;
const HISTORY_DAYS = 364; // haftalık grafik ve etki kıyası en fazla bir yıl geriye bakar
const DEFAULTS: AdSettings = { monthlyCap: 0, maxCallCost: 0, openHour: 11, closeHour: 24 };

export async function currentAccountId(): Promise<string | null> {
  const seen = await AdAccountModel.findOne().sort({ lastSeenAt: -1 }).select("accountId").lean();
  if (seen) return seen.accountId;
  // Köprü ekrandan önce kuruldu: rakam var, hesap kaydı henüz yok.
  const stat = await AdHourlyStatModel.findOne().sort({ date: -1 }).select("accountId").lean();
  return stat?.accountId ?? null;
}

export async function getAdOverview(days: number): Promise<AdOverview> {
  await connectDB();
  const accountId = (await currentAccountId()) ?? "";
  await expireOldCommands(accountId);

  const today = istanbulDateISO();
  const from = isoPlusDays(today, -HISTORY_DAYS);
  const [account, stats, actions, orders, commandDocs, month] = await Promise.all([
    AdAccountModel.findOne({ accountId }).lean(),
    AdHourlyStatModel.find({ accountId, date: { $gte: from } })
      .select("date hour cost impressions clicks conversions allConversions updatedAt")
      .lean() as unknown as Promise<
      { date: string; hour: number; cost: number; impressions: number; clicks: number; conversions: number; allConversions: number; updatedAt: Date }[]
    >,
    AdActionStatModel.find({ accountId, date: { $gte: from } })
      .select("date category conversions")
      .lean() as unknown as Promise<{ date: string; category: string; conversions: number }[]>,
    getPhoneOrders(new Date(`${from}T00:00:00+03:00`)),
    AdCommandModel.find({ accountId }).sort({ createdAt: -1 }).limit(30).lean() as unknown as Promise<
      (Omit<AdCommandView, "id" | "createdAt" | "finishedAt"> & { _id: unknown; createdAt: Date; finishedAt?: Date })[]
    >,
    monthCost(accountId),
  ]);

  // ─── Günler ───
  const byDay = new Map<string, AdDay>();
  for (let d = from; d <= today; d = isoPlusDays(d, 1)) {
    byDay.set(d, { date: d, cost: 0, impressions: 0, clicks: 0, calls: 0, interactions: 0, orders: 0, newCustomers: 0 });
  }
  let firstStat: string | null = null;
  let lastAdDate: string | null = null;
  let lastStatMs = 0;
  for (const s of stats) {
    if (!firstStat || s.date < firstStat) firstStat = s.date;
    if (s.cost >= 1 && (!lastAdDate || s.date > lastAdDate)) lastAdDate = s.date;
    lastStatMs = Math.max(lastStatMs, s.updatedAt.getTime());
    const d = byDay.get(s.date);
    if (!d) continue;
    d.cost += s.cost;
    d.impressions += s.impressions;
    d.clicks += s.clicks;
    d.calls += s.conversions;
    d.interactions += s.allConversions;
  }
  // Saatlik kayıttaki "dönüşüm" yol tarifini de içerebilir; işlem dökümü olan
  // günlerde yalnız gerçek aramalar sayılır.
  const callsByDay = new Map<string, number>();
  for (const a of actions) {
    const n = CALL_CATEGORIES.includes(a.category) ? a.conversions : 0;
    callsByDay.set(a.date, (callsByDay.get(a.date) ?? 0) + n);
  }
  let callsExact = true;
  for (const d of byDay.values()) {
    const exact = callsByDay.get(d.date);
    if (exact !== undefined) d.calls = exact;
    else if (d.calls > 0) callsExact = false;
    d.interactions = Math.max(0, d.interactions - d.calls);
  }
  const orderHours = orders.map((o) => {
    const day = istanbulDateISO(o.at);
    const d = byDay.get(day);
    if (d) {
      d.orders++;
      if (o.isNew) d.newCustomers++;
    }
    return { day, hour: (o.at.getUTCHours() + 3) % 24 };
  });
  const all = [...byDay.values()];

  // ─── Haftalar: yalnız köprünün rakam bildirdiği aralık; dışı "reklamsız" değil "bilinmiyor" ───
  const knownUntil = istanbulDateISO(Math.max(account?.lastSeenAt?.getTime() ?? 0, lastStatMs));
  const weeks = firstStat
    ? fullWeeks(all.filter((d) => d.date >= firstStat! && d.date < knownUntil && d.date < mondayOf(today)))
    : [];
  const effect = adEffect(weeks);

  // ─── Saatler ───
  const start = days === ALL_DAYS ? (firstStat ?? today) : isoPlusDays(today, -(days - 1));
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, cost: 0, orders: 0 }));
  const recentHours = Array.from({ length: 24 }, (_, hour) => ({ hour, cost: 0 }));
  const recentFrom = isoPlusDays(today, -13);
  for (const s of stats) {
    if (s.date >= start) hourly[s.hour].cost += s.cost;
    if (s.date >= recentFrom) recentHours[s.hour].cost += s.cost;
  }
  for (const o of orderHours) if (o.day >= start) hourly[o.hour].orders++;
  const costSum = hourly.reduce((s, h) => s + h.cost, 0);
  const orderSum = hourly.reduce((s, h) => s + h.orders, 0);

  const period = all.filter((d) => d.date >= start);
  const settings: AdSettings = { ...DEFAULTS, ...(account?.settings ?? {}) };
  const campaigns: AdCampaign[] = (account?.campaigns ?? []) as AdCampaign[];
  const bridge: BridgeState = !account?.lastSeenAt
    ? stats.length ? "old" : "none"
    : account.scriptVersion < 2
      ? "old"
      : Date.now() - account.lastSeenAt.getTime() > SILENT_MS
        ? "silent"
        : "ok";
  const commands: AdCommandView[] = commandDocs.map((c) => ({
    id: String(c._id),
    campaignId: c.campaignId,
    campaignName: c.campaignName,
    action: c.action,
    amount: c.amount,
    before: c.before,
    by: c.by,
    reason: c.reason,
    status: c.status,
    error: c.error,
    createdAt: c.createdAt.toISOString(),
    finishedAt: c.finishedAt?.toISOString(),
  }));
  const canManage = account?.canManage ?? false;
  const maxDailyBudget = account?.maxDailyBudget ?? 0;

  return {
    days,
    account: accountId
      ? {
          id: accountId,
          lastSeenAt: account?.lastSeenAt?.toISOString() ?? (lastStatMs ? new Date(lastStatMs).toISOString() : null),
          canManage,
          maxDailyBudget,
          campaigns,
        }
      : null,
    bridge,
    settings,
    today: all[all.length - 1],
    monthCost: month,
    lastAdDate,
    current: totals(period),
    previous: totals(all.slice(-2 * days, -days)),
    previousKnown: days !== ALL_DAYS && !!firstStat && firstStat <= isoPlusDays(start, -days),
    trend: trendOf(period),
    callsExact,
    weeks: weeks.slice(-26),
    effect,
    hours: hourly.map((h) => ({
      ...h,
      costShare: costSum ? (h.cost / costSum) * 100 : 0,
      orderShare: orderSum ? (h.orders / orderSum) * 100 : 0,
    })),
    advice: buildAdvice({
      bridge,
      canManage,
      maxDailyBudget,
      campaigns,
      settings,
      recent: all.slice(-14),
      recentHours,
      monthCost: month,
      effect,
      commands,
    }),
    commands,
  };
}

export async function saveAdSettings(s: AdSettings): Promise<{ ok: boolean; error?: string }> {
  const accountId = await currentAccountId();
  if (!accountId) return { ok: false, error: "Önce köprüyü kurun" };
  const money = (v: unknown) => Math.min(1_000_000, Math.max(0, Math.round(Number(v) || 0)));
  const hour = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 24 ? n : fallback;
  };
  await AdAccountModel.updateOne(
    { accountId },
    {
      $set: {
        settings: {
          monthlyCap: money(s.monthlyCap),
          maxCallCost: money(s.maxCallCost),
          openHour: hour(s.openHour, DEFAULTS.openHour) % 24,
          closeHour: hour(s.closeHour, DEFAULTS.closeHour),
        },
      },
    },
    { upsert: true },
  );
  return { ok: true };
}
