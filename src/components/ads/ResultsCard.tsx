"use client";

import { Bar, BarChart, LabelList, XAxis } from "recharts";
import { Eye, MousePointerClick, PhoneCall, Store } from "lucide-react";

import { Card } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, formatCurrencyShort } from "@/lib/utils";
import type { AdOverview, AdTrendPoint } from "@/lib/ads/types";
import { PeriodPicker } from "./PeriodPicker";
import { AD_COLOR, TooltipBox } from "./chartParts";
import { dayTR, num } from "./format";

const config = { calls: { label: "Arama", color: AD_COLOR } } satisfies ChartConfig;

/** Reklamın getirdikleri: gören → tıklayan → ilgilenen → arayan. */
export function ResultsCard({
  data,
  days,
  onDays,
}: {
  data: AdOverview;
  days: number;
  onDays: (d: number) => void;
}) {
  const c = data.current;
  const stale = data.days !== days;
  const tiles = [
    { icon: Eye, label: "kez görüldü", value: c.impressions, sub: `${num(c.adDays)} gün yayında` },
    {
      icon: MousePointerClick,
      label: "kez tıklandı",
      value: c.clicks,
      sub: c.clicks ? `tıklama başı ${formatCurrencyShort(c.cost / c.clicks)}` : "",
    },
    { icon: Store, label: "kez ilgilenildi", value: c.interactions, sub: "menü, yol tarifi, site" },
    {
      icon: PhoneCall,
      label: "arama geldi",
      value: c.calls,
      sub: c.callCost !== null ? `arama başı ${formatCurrencyShort(c.callCost)}` : "",
      main: true,
    },
  ];

  return (
    <Card className="min-h-0 min-w-0 flex-1 gap-3 p-4 shadow-xs">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="text-lg font-bold tracking-tight">
          {stale ? "Reklamın getirdikleri" : `${formatCurrencyShort(c.cost)} reklam ne getirdi?`}
        </h2>
        <PeriodPicker days={days} onDays={onDays} />
      </div>

      {stale ? (
        <Skeleton className="min-h-24 flex-1 rounded-lg" />
      ) : (
        <>
          <ul className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-4">
            {tiles.map((t) => (
              <li
                key={t.label}
                className={cn(
                  "rounded-lg px-3 py-2",
                  t.main ? "bg-amber-100 dark:bg-amber-950/60" : "bg-muted/60",
                )}
              >
                <p className="flex items-center gap-2 text-2xl font-bold leading-tight tabular-nums">
                  <t.icon className="size-4.5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
                  {num(t.value)}
                </p>
                <p className="text-sm font-medium">{t.label}</p>
                <p className="truncate text-xs text-muted-foreground">{t.sub || "\u00a0"}</p>
              </li>
            ))}
          </ul>
          <CallsChart data={data} />
        </>
      )}
    </Card>
  );
}

function CallsChart({ data }: { data: AdOverview }) {
  const { unit, points } = data.trend;
  if (data.current.cost < 1) {
    return (
      <p className="m-auto text-center text-sm text-muted-foreground">
        Bu dönemde reklam yayında değildi
        {data.lastAdDate && `; son yayın ${dayTR(data.lastAdDate, true)}`}.
      </p>
    );
  }
  // Reklamın başlamadığı ve bittiği boş haftalar çizilmez.
  const active = (p: AdTrendPoint) => p.cost >= 1;
  const from = points.findIndex(active);
  const to = points.findLastIndex(active);
  const rows = points.slice(from, to + 1).map((p) => ({ ...p, label: dayTR(p.start) }));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <p className="shrink-0 text-sm">
        <span className="font-medium">{unit === "week" ? "Hafta hafta" : "Gün gün"} gelen arama</span>
        {!data.callsExact && (
          <span className="text-xs text-muted-foreground"> · bir kısmı yol tarifi, yeni köprüyle ayrılacak</span>
        )}
      </p>
      <ChartContainer config={config} className="aspect-auto min-h-0 w-full flex-1">
        <BarChart data={rows} margin={{ left: 4, right: 4, top: 18, bottom: 0 }} barCategoryGap="16%">
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} minTickGap={12} />
          <ChartTooltip
            cursor={{ fill: "var(--muted)", opacity: 0.5 }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as (AdTrendPoint & { label: string }) | undefined;
              if (!active || !p) return null;
              return (
                <TooltipBox
                  title={unit === "week" ? `${p.label} haftası` : p.label}
                  rows={[
                    { color: AD_COLOR, label: "Arama", value: num(p.calls) },
                    { label: "Tıklama", value: num(p.clicks) },
                    { label: "Harcama", value: formatCurrencyShort(p.cost) },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="calls" fill="var(--color-calls)" radius={[6, 6, 0, 0]} maxBarSize={44}>
            <LabelList
              dataKey="calls"
              position="top"
              className="fill-foreground font-semibold"
              formatter={(v) => (Number(v) > 0 ? num(Number(v)) : "")}
            />
          </Bar>
        </BarChart>
      </ChartContainer>
    </div>
  );
}
