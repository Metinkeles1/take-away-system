// Reklam modülünün ortak tipleri (sunucu + ekran). Panelin başka yerine bağlı değil.

/** "Tümü" dönemi: ilk reklam kaydından bugüne. */
export const ALL_DAYS = 365;

export type AdAction = "pause" | "enable" | "budget";
export type AdCommandStatus = "pending" | "done" | "failed" | "cancelled" | "expired";

export interface AdCampaign {
  id: string;
  name: string;
  status: string;
  type: string;
  primaryStatus: string;
  reasons: string[];
  dailyBudget: number;
  budgetShared: boolean;
}

export interface AdSettings {
  monthlyCap: number;
  maxCallCost: number;
  openHour: number;
  closeHour: number;
}

export interface AdCommandView {
  id: string;
  campaignId: string;
  campaignName: string;
  action: AdAction;
  amount?: number;
  before: string;
  by: "panel" | "rule";
  reason: string;
  status: AdCommandStatus;
  error?: string;
  createdAt: string;
  finishedAt?: string;
}

/** Bir günün özeti (İstanbul günü). */
export interface AdDay {
  date: string; // YYYY-MM-DD
  cost: number;
  impressions: number;
  clicks: number;
  calls: number;
  interactions: number; // arama dışındaki ilgilenmeler: menü, yol tarifi, site
  orders: number; // telefon siparişi
  newCustomers: number; // ilk kez sipariş veren numara
}

export interface AdTotals {
  cost: number;
  impressions: number;
  interactions: number;
  /** Reklamın para harcadığı gün sayısı. */
  adDays: number;
  clicks: number;
  calls: number;
  orders: number;
  newCustomers: number;
  /** Arama başı maliyet; arama yoksa null. */
  callCost: number | null;
}

/** Grafik noktası: bir gün ya da pazartesiden başlayan bir hafta. */
export interface AdTrendPoint {
  start: string;
  cost: number;
  clicks: number;
  calls: number;
}

export interface AdWeek {
  start: string; // pazartesi
  cost: number;
  orders: number;
  newCustomers: number;
  /** on = reklamlı, off = reklamsız, mixed = haftanın bir kısmı → kıyasa girmez. */
  kind: "on" | "off" | "mixed";
}

export interface AdEffect {
  onWeeks: number;
  offWeeks: number;
  onOrders: number;
  offOrders: number;
  onNew: number;
  offNew: number;
  onCost: number;
  /** Reklamlı haftada fazladan gelen sipariş (haftalık ortalama farkı). */
  extraOrders: number;
  costPerExtra: number | null;
  verdict: "insufficient" | "positive" | "none" | "negative";
}

export interface AdHour {
  hour: number;
  costShare: number; // %
  orderShare: number; // %
  cost: number;
  orders: number;
}

export type AdviceTone = "bad" | "warn" | "info" | "good";

export interface Advice {
  id: string;
  tone: AdviceTone;
  title: string;
  detail: string;
  /** Tek tıkla verilebilecek talimat (onay penceresi açılır). */
  command?: { campaignId: string; action: AdAction; amount?: number; label: string };
  /** Ayar penceresini açar. */
  openSettings?: boolean;
}

export type BridgeState = "none" | "old" | "silent" | "ok";

export interface AdOverview {
  days: number;
  account: {
    id: string;
    lastSeenAt: string | null;
    canManage: boolean;
    maxDailyBudget: number;
    campaigns: AdCampaign[];
  } | null;
  bridge: BridgeState;
  settings: AdSettings;
  today: AdDay;
  monthCost: number;
  lastAdDate: string | null;
  current: AdTotals;
  previous: AdTotals;
  /** Önceki dönemin tamamında reklam kaydı var mı (köprüden öncesi bilinmiyor). */
  previousKnown: boolean;
  trend: { unit: "day" | "week"; points: AdTrendPoint[] };
  /** Aramalar yol tarifinden ayrılabiliyor mu (yeni köprü bütün günleri gönderdi mi). */
  callsExact: boolean;
  weeks: AdWeek[];
  effect: AdEffect;
  hours: AdHour[];
  advice: Advice[];
  commands: AdCommandView[];
}

export type AdPanelRequest =
  | { type: "command"; campaignId: string; action: AdAction; amount?: number }
  | { type: "cancel"; id: string }
  | { type: "settings"; settings: AdSettings };
