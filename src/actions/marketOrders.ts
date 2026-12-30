"use server";

import { getTrendyolOrdersForList } from "@/actions/trendyolArchive";
import { getYemeksepetiOrdersForList } from "@/actions/yemeksepetiCourier";
import { getMigrosOrdersForList } from "@/actions/migrosCourier";
import type { OrdersPeriod } from "@/actions/orders";
import type { Order } from "@/types";

// Siparişler sayfasının pazaryeri listesi (salt okunur): üç kanal tek istekte.
// Biri okunamazsa diğerleri yine gelir.
export async function getMarketOrdersForList(period: OrdersPeriod): Promise<Order[]> {
  const lists = await Promise.all([
    getTrendyolOrdersForList(period).catch(() => [] as Order[]),
    getYemeksepetiOrdersForList(period).catch(() => [] as Order[]),
    getMigrosOrdersForList(period).catch(() => [] as Order[]),
  ]);
  return lists.flat();
}
