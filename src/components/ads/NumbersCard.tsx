"use client";

import { Area, AreaChart, CartesianGrid, ReferenceArea, XAxis, YAxis } from "recharts";

import { Card } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { StatStrip, StripStat } from "@/components/dashboard/komuta/KomutaUI";
import { isOpenHour } from "@/lib/ads/metrics";
import { formatCurrencyShort } from "@/lib/utils";
import { ALL_DAYS, type AdHour, type AdOverview, type AdSettings } from "@/lib/ads/types";
import { PeriodPicker } from "./PeriodPicker";
import { AD_COLOR, ORDER_COLOR, Legend, TooltipBox } from "./chartParts";
import { dayTR, num } from "./format";

const config = {
  costShare: { label: "Reklam parası", color: AD_COLOR },
  orderShare: { label: "Telefon siparişi", color: ORDER_COLOR },
} satisfies ChartConfig;

export function NumbersCard({
  data,
  days,
  onDays,
}: {
  data: AdOverview;
  days: number;
  onDays: (d: number) => void;
}) {
  const { current: c, previous: p } = data;
  const stale = data.days !== days;
  const isAll = data.days === ALL_DAYS;
  const before = (v: string) => (isAll ? "ilk reklamdan bugüne" : `önceki ${data.days} gün: ${v}`);

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <h2 className="hidden text-sm text-muted-foreground sm:block">Aramaları Google sayar; siparişlerin hepsi reklamdan gelmez.</h2>
        <PeriodPicker days={days} onDays={onDays} />
      </div>
      <StatStrip className="shrink-0 grid-cols-2 lg:grid-cols-4">
        <StripStat
          label="Reklama giden para"
          value={formatCurrencyShort(c.cost)}
          sub={isAll || data.previousKnown ? before(formatCurrencyShort(p.cost)) : "önceki dönemin kaydı eksik"}
          isLoading={stale}
        />
        <StripStat
          label="Reklamdan gelen arama"
          value={num(c.calls)}
          sub={c.callCost !== null ? `bir arama ${formatCurrencyShort(c.callCost)}` : `${num(c.clicks)} tıklama`}
          isLoading={stale}
        />
        <StripStat
          label="Tüm telefon siparişleri"
          value={num(c.orders)}
          sub={before(num(p.orders))}
          isLoading={stale}
        />
        <StripStat
          label="İlk kez arayan müşteri"
          value={num(c.newCustomers)}
          sub={before(num(p.newCustomers))}
          isLoading={stale}
        />
      </StatStrip>
      {!stale && c.cost >= 1 ? (
        <HoursChart hours={data.hours} settings={data.settings} />
      ) : (
        !stale && (
          <Card className="min-h-0 flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground shadow-xs">
            <p>
            {isAll ? "Kayıtlarda" : `Son ${data.days} günde`} reklam harcaması yok
            {data.lastAdDate && `; son harcama ${dayTR(data.lastAdDate, true)}`}. Saat dağılımı reklam
            çalıştığında görünür.
            </p>
          </Card>
        )
      )}
    </section>
  );
}

function HoursChart({ hours, settings }: { hours: AdHour[]; settings: AdSettings }) {
  // Gün 06:00'da başlar: gece yarısından sonraki saatler akşamın devamı olarak sağda durur.
  const rows = [...hours.slice(6), ...hours.slice(0, 6)].map((h) => ({
    ...h,
    label: String(h.hour).padStart(2, "0"),
  }));
  const isClosed = (h: AdHour) => !isOpenHour(h.hour, settings.openHour, settings.closeHour % 24);
  const closed = hours.filter(isClosed).reduce((s, h) => s + h.cost, 0);
  const top = (k: "cost" | "orders") => hours.reduce((a, b) => (b[k] > a[k] ? b : a)).hour;
  // Dükkanın kapalı olduğu kesintisiz aralıklar (grafikte gri zemin).
  const closedRuns: { from: string; to: string }[] = [];
  rows.forEach((r, i) => {
    if (!isClosed(r)) return;
    if (i > 0 && isClosed(rows[i - 1])) closedRuns[closedRuns.length - 1].to = r.label;
    else closedRuns.push({ from: r.label, to: r.label });
  });
  return (
    <Card className="min-h-0 flex-1 gap-2 p-4 shadow-xs">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
        <div>
          <h3 className="text-lg font-bold tracking-tight">
            {top("cost") === top("orders")
              ? `Paranın ve siparişin en yoğun saati aynı: ${top("orders")}:00`
              : `Para en çok saat ${top("cost")}:00, sipariş en çok saat ${top("orders")}:00`}
          </h3>
          <p className="text-sm text-muted-foreground">
            {closed >= 1
              ? `Dükkan kapalıyken ${formatCurrencyShort(closed)} harcanmış (gri alan).`
              : "Dükkan kapalıyken (gri alan) harcama yok."}
          </p>
        </div>
        <Legend items={[{ color: AD_COLOR, label: "Reklam parası" }, { color: ORDER_COLOR, label: "Telefon siparişi" }]} />
      </div>
      <ChartContainer config={config} className="aspect-auto min-h-0 w-full flex-1">
        <AreaChart data={rows} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
          <defs>
            {(["costShare", "orderShare"] as const).map((k) => (
              <linearGradient key={k} id={`ads-${k}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={`var(--color-${k})`} stopOpacity={0.28} />
                <stop offset="100%" stopColor={`var(--color-${k})`} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} strokeOpacity={0.4} />
          {closedRuns.map((r) => (
            <ReferenceArea key={r.from} x1={r.from} x2={r.to} fill="var(--muted-foreground)" fillOpacity={0.12} />
          ))}
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} minTickGap={16} />
          <YAxis width={36} tickLine={false} axisLine={false} tickCount={4} tickFormatter={(v: number) => `%${Math.round(v)}`} />
          <ChartTooltip
            cursor={{ stroke: "var(--border)" }}
            content={({ active, payload }) => {
              const h = payload?.[0]?.payload as (AdHour & { label: string }) | undefined;
              if (!active || !h) return null;
              return (
                <TooltipBox
                  title={`${h.label}:00 – ${String((h.hour + 1) % 24).padStart(2, "0")}:00`}
                  rows={[
                    { color: AD_COLOR, label: "Reklam", value: `${formatCurrencyShort(h.cost)} (%${num(h.costShare, 1)})` },
                    { color: ORDER_COLOR, label: "Sipariş", value: `${num(h.orders)} (%${num(h.orderShare, 1)})` },
                  ]}
                />
              );
            }}
          />
          {(["orderShare", "costShare"] as const).map((k) => (
            <Area
              key={k}
              dataKey={k}
              type="monotone"
              stroke={`var(--color-${k})`}
              strokeWidth={2}
              fill={`url(#ads-${k})`}
              dot={false}
              activeDot={{ r: 4 }}
            />
          ))}
        </AreaChart>
      </ChartContainer>
    </Card>
  );
}
