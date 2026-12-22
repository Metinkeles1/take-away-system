"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { cn, formatCurrencyShort } from "@/lib/utils";
import type { AdEffect, AdWeek } from "@/lib/ads/types";
import { AD_COLOR, MIXED_COLOR, ORDER_COLOR, Legend, TooltipBox } from "./chartParts";
import { dayTR, num } from "./format";

const config = {
  orders: { label: "Telefon siparişi", color: ORDER_COLOR },
} satisfies ChartConfig;

const KIND = {
  on: { color: AD_COLOR, label: "Reklamlı hafta" },
  off: { color: ORDER_COLOR, label: "Reklamsız hafta" },
  mixed: { color: MIXED_COLOR, label: "Kısmen reklamlı" },
} as const;

function verdict(e: AdEffect): { title: string; text: string } {
  const spent = `Haftada ortalama ${formatCurrencyShort(e.onCost)} reklam verilmiş`;
  const diff = Math.abs(Math.round(e.onOrders) - Math.round(e.offOrders));
  switch (e.verdict) {
    case "insufficient":
      return {
        title: "Karar için henüz erken",
        text: `En az 3 reklamlı ve 3 reklamsız tam hafta gerekiyor; şu an ${e.onWeeks} ve ${e.offWeeks} var.`,
      };
    case "positive":
      return {
        title: `Reklam haftada ${num(e.extraOrders)} fazla sipariş getiriyor`,
        text: `Fazladan her sipariş ${formatCurrencyShort(e.costPerExtra ?? 0)} reklama mal oluyor. Bir siparişten kârınız bundan yüksekse kazandırıyor.`,
      };
    case "negative":
      return {
        title: "Toplam siparişte artış görünmüyor",
        text: `${spent}, sipariş daha az gelmiş. Mevsim ve tatil de etkilemiş olabilir.`,
      };
    case "none":
      return {
        title: "Toplam siparişte artış görünmüyor",
        text:
          diff === 0
            ? `${spent}, gelen sipariş sayısı aynı kalmış.`
            : `${spent}; aradaki ${diff} siparişlik fark, her hafta görülen normal oynama kadar.`,
      };
  }
}

function CompareBar({ kind, orders, max }: { kind: "on" | "off"; orders: number; max: number }) {
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium">{kind === "on" ? "Reklam varken" : "Reklam yokken"}</p>
      <div className="flex items-center gap-3">
        <div className="h-12 flex-1 rounded-lg bg-muted lg:h-20" aria-hidden>
          <div
            className="h-full rounded-lg"
            style={{ width: `${max ? (orders / max) * 100 : 0}%`, backgroundColor: KIND[kind].color }}
          />
        </div>
        <p className="w-20 shrink-0 leading-none">
          <span className="text-3xl font-bold tabular-nums">{num(orders)}</span>
          <span className="mt-1 block text-xs text-muted-foreground">sipariş/hafta</span>
        </p>
      </div>
    </div>
  );
}

export function EffectCard({
  effect: e,
  weeks,
  className,
}: {
  effect: AdEffect;
  weeks: AdWeek[];
  className?: string;
}) {
  const [detail, setDetail] = useState(false);
  const v = verdict(e);
  const comparable = e.onWeeks > 0 && e.offWeeks > 0;

  return (
    <Card className={cn("min-h-0 gap-3 p-4 shadow-xs sm:p-5", className)}>
      <div className="flex shrink-0 items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">{detail ? "Hafta hafta telefon siparişi" : v.title}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {detail ? "Her çubuk bir hafta. Boyu, o hafta gelen sipariş sayısı." : v.text}
          </p>
        </div>
        {weeks.length > 1 && (
          <Button variant="outline" size="sm" onClick={() => setDetail((d) => !d)}>
            {detail ? "Özete dön" : "Hafta hafta gör"}
          </Button>
        )}
      </div>

      {detail ? (
        <WeeksChart weeks={weeks} />
      ) : comparable ? (
        <>
          <div className="flex min-h-0 flex-1 flex-col justify-center gap-5 overflow-y-auto">
            <CompareBar kind="on" orders={e.onOrders} max={Math.max(e.onOrders, e.offOrders)} />
            <CompareBar kind="off" orders={e.offOrders} max={Math.max(e.onOrders, e.offOrders)} />
          </div>
          <p className="shrink-0 text-xs text-muted-foreground">
            {e.onWeeks} reklamlı ve {e.offWeeks} reklamsız haftanın ortalaması. Haftada birkaç siparişlik katkı bu kıyasta görünmez.
          </p>
        </>
      ) : (
        <p className="m-auto max-w-sm text-center text-sm text-muted-foreground">
          Karşılaştırma, reklamlı ve reklamsız haftalar biriktikçe burada görünecek.
        </p>
      )}
    </Card>
  );
}

function WeeksChart({ weeks }: { weeks: AdWeek[] }) {
  const rows = weeks.map((w) => ({ ...w, label: dayTR(w.start) }));
  return (
    <>
      <ChartContainer config={config} className="aspect-auto min-h-0 w-full flex-1">
        <BarChart data={rows} margin={{ left: 0, right: 4, top: 8, bottom: 0 }} barCategoryGap="18%">
          <CartesianGrid vertical={false} strokeOpacity={0.4} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} minTickGap={12} />
          <YAxis width={32} tickLine={false} axisLine={false} tickCount={4} />
          <ChartTooltip
            cursor={{ fill: "var(--muted)", opacity: 0.5 }}
            content={({ active, payload }) => {
              const w = payload?.[0]?.payload as (AdWeek & { label: string }) | undefined;
              if (!active || !w) return null;
              return (
                <TooltipBox
                  title={`${w.label} haftası`}
                  rows={[
                    { color: KIND[w.kind].color, label: "Telefon siparişi", value: num(w.orders) },
                    { label: "Yeni müşteri", value: num(w.newCustomers) },
                    { label: "Reklam harcaması", value: formatCurrencyShort(w.cost) },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="orders" radius={[6, 6, 0, 0]} maxBarSize={44}>
            {rows.map((w) => (
              <Cell key={w.start} fill={KIND[w.kind].color} />
            ))}
          </Bar>
        </BarChart>
      </ChartContainer>
      <div className="shrink-0">
        <Legend items={(["on", "off", "mixed"] as const).filter((k) => rows.some((w) => w.kind === k)).map((k) => KIND[k])} />
      </div>
    </>
  );
}
