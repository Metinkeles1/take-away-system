"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Bike, ClipboardCheck, Package } from "lucide-react";

import { type DashboardPeriod } from "@/lib/dashboardPeriods";
import { type OrderSource } from "@/types";
import { Segmented } from "../KomutaUI";
import { ProductPerformance } from "./ProductPerformance";
import { CourierPerformance } from "./CourierPerformance";
import { FollowUp } from "./FollowUp";

export type PerfView = "urun" | "kurye" | "takip";

const VIEWS: { id: PerfView; label: string; icon: React.ElementType }[] = [
  { id: "urun", label: "Ürünler", icon: Package },
  { id: "kurye", label: "Kuryeler", icon: Bike },
  { id: "takip", label: "Takip", icon: ClipboardCheck },
];

// Komuta › Performans: ürün satış hareketi + kurye teslim süreleri +
// takip (pinlenmemiş siparişler, açılan açık hesaplar). Görünüm
// adreste (?g=kurye) — Genel Bakış'taki "Dikkat" şeridi doğrudan açabilsin.
export function KomutaPerformancePanel({
  period,
  channel,
  dayOffset,
}: {
  period: DashboardPeriod;
  channel: OrderSource | "all";
  dayOffset: number;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const g = params.get("g");
  const view: PerfView = g === "kurye" || g === "takip" ? g : "urun";

  const setView = (v: PerfView) => {
    const next = new URLSearchParams(params.toString());
    if (v === "urun") next.delete("g");
    else next.set("g", v);
    const qs = next.toString();
    window.history.replaceState(null, "", `${pathname}${qs ? `?${qs}` : ""}`);
  };

  return (
    <div className="flex flex-col gap-4">
      <Segmented ariaLabel="Performans görünümü" value={view} onChange={setView} options={VIEWS} className="self-start" />
      {view === "urun" ? (
        <ProductPerformance period={period} channel={channel} dayOffset={dayOffset} />
      ) : view === "takip" ? (
        <FollowUp period={period} dayOffset={dayOffset} />
      ) : (
        <CourierPerformance period={period} channel={channel} dayOffset={dayOffset} />
      )}
    </div>
  );
}
