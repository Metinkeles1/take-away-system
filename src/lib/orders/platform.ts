// Pazaryeri (Trendyol / Yemeksepeti / Migros) siparişleri için ortak yardımcılar.
// Kurye ekranı ve panel, kaynağa göre doğru sunucu işlemini buradan seçer —
// her iki platformun işlemleri aynı imzaya sahip (ref = order.externalRef).

import {
  claimTrendyolPackage,
  unclaimTrendyolPackage,
  takeOverTrendyolPackage,
  claimManyTrendyolPackages,
  shipTrendyolCourierPackage,
  deliverTrendyolCourierPackage,
} from "@/actions/trendyolCourier";
import {
  claimYemeksepetiOrder,
  unclaimYemeksepetiOrder,
  takeOverYemeksepetiOrder,
  claimManyYemeksepetiOrders,
  shipYemeksepetiOrder,
  deliverYemeksepetiOrder,
} from "@/actions/yemeksepetiCourier";
import {
  claimMigrosOrder,
  unclaimMigrosOrder,
  takeOverMigrosOrder,
  claimManyMigrosOrders,
  shipMigrosOrder,
  deliverMigrosOrder,
} from "@/actions/migrosCourier";
import type { Order } from "@/types";

export type PlatformSource = "trendyol" | "yemeksepeti" | "migros";

type Result = { ok: boolean; error?: string; takenBy?: string };

export interface PlatformOps {
  claim: (ref: string, courier: string) => Promise<Result>;
  unclaim: (ref: string, courier: string) => Promise<Result>;
  takeOver: (ref: string, courier: string, from: string) => Promise<Result>;
  claimMany: (refs: string[], courier: string) => Promise<{ ok: boolean; error?: string }>;
  ship: (ref: string, courier?: string) => Promise<Result>;
  deliver: (ref: string, courier?: string) => Promise<Result>;
}

const OPS: Record<PlatformSource, PlatformOps> = {
  trendyol: {
    claim: claimTrendyolPackage,
    unclaim: unclaimTrendyolPackage,
    takeOver: takeOverTrendyolPackage,
    claimMany: claimManyTrendyolPackages,
    ship: shipTrendyolCourierPackage,
    deliver: deliverTrendyolCourierPackage,
  },
  yemeksepeti: {
    claim: claimYemeksepetiOrder,
    unclaim: unclaimYemeksepetiOrder,
    takeOver: takeOverYemeksepetiOrder,
    claimMany: claimManyYemeksepetiOrders,
    ship: shipYemeksepetiOrder,
    deliver: deliverYemeksepetiOrder,
  },
  migros: {
    claim: claimMigrosOrder,
    unclaim: unclaimMigrosOrder,
    takeOver: takeOverMigrosOrder,
    claimMany: claimManyMigrosOrders,
    ship: shipMigrosOrder,
    deliver: deliverMigrosOrder,
  },
};

export const PLATFORM_NAME: Record<PlatformSource, string> = {
  trendyol: "Trendyol",
  yemeksepeti: "Yemeksepeti",
  migros: "Migros",
};

// Kanalı bir bakışta ayırmak için kısa etiket + renk (kurye kartı, liste, harita
// iğnesi hep bunu kullanır). Renkler bilerek birbirinden uzak: turuncu / pembe / sarı.
export const PLATFORM_SHORT: Record<PlatformSource, string> = {
  trendyol: "TY",
  yemeksepeti: "YS",
  migros: "MG",
};

export const PLATFORM_HEX: Record<PlatformSource, string> = {
  trendyol: "#f97316", // orange-500
  yemeksepeti: "#db2777", // pink-600
  migros: "#ca8a04", // yellow-600
};

// Pazaryeri siparişi mi? (ödeme platformda belirlenir, pin/açık hesap yok,
// "Yola çıktım" adımı var.)
export function isPlatformOrder(o: Pick<Order, "source">): o is Order & { source: PlatformSource } {
  return o.source === "trendyol" || o.source === "yemeksepeti" || o.source === "migros";
}

export function platformOps(o: Order): PlatformOps | null {
  return isPlatformOrder(o) ? OPS[o.source] : null;
}

// Toplu üstlenme: kendi siparişler (doc id) + her platformun ref listesi.
export function splitByPlatform(orders: Order[]): {
  own: string[];
  platform: { ops: PlatformOps; refs: string[] }[];
} {
  const own: string[] = [];
  const refs: Record<PlatformSource, string[]> = { trendyol: [], yemeksepeti: [], migros: [] };
  for (const o of orders) {
    if (isPlatformOrder(o)) {
      if (o.externalRef) refs[o.source].push(o.externalRef);
    } else own.push(o.id);
  }
  return {
    own,
    platform: (Object.keys(refs) as PlatformSource[])
      .filter((k) => refs[k].length > 0)
      .map((k) => ({ ops: OPS[k], refs: refs[k] })),
  };
}
