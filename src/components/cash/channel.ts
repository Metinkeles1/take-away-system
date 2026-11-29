import type { CourierCashOrder } from "@/actions/courierCash";

export type CashSource = CourierCashOrder["source"];

// Kuryedeki para dökümünde siparişin geldiği kanal — kısa etiket + renk.
export const CASH_CHANNEL: Record<CashSource, { short: string; name: string; chip: string }> = {
  trendyol: {
    short: "TY",
    name: "Trendyol",
    chip: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  },
  yemeksepeti: {
    short: "YS",
    name: "Yemeksepeti",
    chip: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  },
  migros: {
    short: "MG",
    name: "Migros",
    chip: "bg-amber-400/20 text-amber-800 dark:text-amber-300",
  },
  manual: {
    short: "Kendi",
    name: "Kendi sipariş",
    chip: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  },
};

export const CASH_CHANNEL_ORDER: CashSource[] = ["manual", "trendyol", "yemeksepeti", "migros"];
