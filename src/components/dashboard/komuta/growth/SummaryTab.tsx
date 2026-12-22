"use client";

import { ChevronRight } from "lucide-react";

import { type KomutaGrowth } from "@/actions/komutaGrowth";
import { growthTrend, recentTurn } from "@/lib/dashboard/growth";
import { cn } from "@/lib/utils";
import { Gauge, ShareDonut } from "./charts";
import { movers, productRows } from "./movers";
import { Dot, Panel, VerdictChip, fmtNum, fmtShort, fmtTL, verdictOf } from "./shared";

const FEW_ORDERS = 100;

interface Finding {
  tone: "up" | "down" | "info";
  title: string;
  detail: string;
  go: () => void;
}

// Açılış: her kaynağın göstergesi + "ne oldu" cümleleri + pay halkası.
export function SummaryTab({
  data,
  colors,
  metric,
  threshold,
  onSource,
  onProduct,
}: {
  data: KomutaGrowth;
  colors: Record<string, string>;
  metric: "orders" | "revenue";
  threshold: number;
  onSource: (id: string) => void;
  onProduct: (key: string) => void;
}) {
  const money = metric === "revenue";
  const fmt = money ? fmtTL : fmtNum;
  const unit = money ? "ciro" : "sipariş";
  const cards = data.sources.map((s) => {
    const o = growthTrend(s.orders);
    return {
      s,
      t: growthTrend(s[metric]),
      turn: recentTurn(s[metric]),
      few: !!o && (o.now + o.before) * o.span < FEW_ORDERS,
    };
  });

  const findings: Finding[] = cards.flatMap(({ s, t, turn, few }) => {
    const go = () => onSource(s.id);
    if (turn) {
      const last = s[metric].slice(-3).map((v) => fmt(v ?? 0)).join(" → ");
      return [
        {
          tone: turn,
          title: `${s.name} ${turn === "down" ? "düşüyor" : "artıyor"}`,
          detail: `Son 3 hafta: ${last} ${unit}`,
          go,
        },
      ];
    }
    const v = verdictOf(t, threshold);
    if (!t || (v !== "up" && v !== "down")) return [];
    return [
      {
        tone: v,
        title: `${s.name} ${v === "up" ? "ilerliyor" : "geriliyor"}`,
        detail: `Haftada ${fmt(t.before)} → ${fmt(t.now)} ${unit}${few ? " (az sipariş)" : ""}`,
        go,
      },
    ];
  });
  findings.sort((a, b) => Number(b.tone === "down") - Number(a.tone === "down"));
  const rows = productRows(data, data.sources.map((s) => s.id));
  const products = [
    ...movers(rows, "up").slice(0, 2).map((r) => ({ r, tone: "up" as const })),
    ...movers(rows, "down").slice(0, 1).map((r) => ({ r, tone: "down" as const })),
  ];
  for (const { r, tone } of products) {
    findings.push({
      tone,
      title: `${r.p.name} ${tone === "up" ? "artıyor" : "azalıyor"}`,
      detail: `Haftada ${fmtNum(r.t.before)} → ${fmtNum(r.t.now)} adet`,
      go: () => onProduct(r.p.key),
    });
  }
  if (findings.length === 0) {
    findings.push({ tone: "info", title: "Belirgin bir değişim yok", detail: "Her şey önceki haftalara yakın gidiyor.", go: () => onSource("own") });
  }

  const share = cards.map(({ s }) => ({
    label: s.name,
    color: colors[s.id],
    value: s[metric].slice(-4).reduce<number>((a, v) => a + (v ?? 0), 0),
  }));
  const total = share.reduce((a, p) => a + p.value, 0);

  return (
    <div className="grid gap-3 lg:h-full lg:grid-rows-[minmax(0,4fr)_minmax(0,5fr)] 2xl:grid-rows-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="grid min-h-0 grid-cols-2 gap-3 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
        {cards.map(({ s, t, turn, few }) => (
          <Panel key={s.id} className="items-center p-3 text-center">
            <h3 className="flex w-full min-w-0 items-center justify-center gap-2 text-sm font-semibold">
              <Dot color={colors[s.id]} />
              <span className="truncate" title={s.name}>
                {s.name}
              </span>
            </h3>
            <div className="mt-1 h-20 min-h-0 w-full lg:h-auto lg:flex-1 2xl:py-4">
              <Gauge pct={t?.pct ?? null} threshold={threshold} />
            </div>
            <div className="mt-1">
              <VerdictChip trend={t} threshold={threshold} />
            </div>
            {t && (
              <p className="mt-1 text-xs text-muted-foreground">
                {fmt(t.before)} → <b className="text-base text-foreground">{fmt(t.now)}</b> {unit}/hafta
              </p>
            )}
            <p
              className={cn(
                "text-[11px] text-muted-foreground",
                turn === "down" && "font-semibold text-rose-700 dark:text-rose-400",
                turn === "up" && "font-semibold text-emerald-700 dark:text-emerald-400",
              )}
            >
              {turn ? `${turn === "down" ? "▼" : "▲"} son hafta ${fmt(s[metric].at(-1) ?? 0)}` : few ? "az sipariş, kesin sayma" : "\u00a0"}
            </p>
          </Panel>
        ))}
      </div>

      <div className="grid min-h-0 gap-3 lg:grid-cols-[3fr_2fr]">
        <Panel>
          <h3 className="mb-1 font-semibold">
            Neler oluyor?
            <span className="ml-2 text-xs font-normal text-muted-foreground">tıklayınca ayrıntısı açılır</span>
          </h3>
          <ul className="-mx-2 grid min-h-0 flex-1 gap-x-3 lg:auto-rows-fr xl:grid-cols-2">
            {findings.slice(0, 6).map((f) => (
              <li key={f.title}>
                <button
                  type="button"
                  onClick={f.go}
                  className="flex h-full w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-full text-xs 2xl:size-10",
                      f.tone === "up" && "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
                      f.tone === "down" && "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300",
                      f.tone === "info" && "bg-muted text-muted-foreground",
                    )}
                    aria-hidden
                  >
                    {f.tone === "up" ? "▲" : f.tone === "down" ? "▼" : "•"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-sm leading-tight font-semibold 2xl:text-lg" title={f.title}>
                      {f.title}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground 2xl:text-base" title={f.detail}>
                      {f.detail}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel>
          <h3 className="mb-2 font-semibold">
            {money ? "Ciro" : "Sipariş"} nereden geliyor?
            <span className="ml-2 text-xs font-normal text-muted-foreground">son 4 hafta</span>
          </h3>
          <ShareDonut parts={share} center={money ? `₺${fmtShort(total)}` : fmtNum(total)} caption={unit} />
        </Panel>
      </div>
    </div>
  );
}
