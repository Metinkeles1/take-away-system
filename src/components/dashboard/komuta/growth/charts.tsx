"use client";

import { Bar, CartesianGrid, Cell, ComposedChart, LabelList, Line, Pie, PieChart, XAxis, YAxis } from "recharts";

import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { type GrowthTrend, type WeekValues } from "@/lib/dashboard/growth";
import { cn } from "@/lib/utils";
import { Dot, VerdictChip, fmtNum, fmtShort, fmtTL, type ColumnAxis } from "./shared";

// Grafik kutusu: kartta kalan yüksekliği doldurur, dar ekranda alt sınırı korur.
function Fill({ className, children }: { className?: string; children: React.ReactElement }) {
  return (
    <div className={cn("relative min-h-44 flex-1 lg:min-h-0", className)}>
      <ChartContainer config={{}} className="absolute inset-0 aspect-auto size-full">
        {children}
      </ChartContainer>
    </div>
  );
}

function Tip({
  title,
  rows,
  total,
}: {
  title: string;
  rows: { label: string; color: string; text: string }[];
  total?: string;
}) {
  return (
    <div className="min-w-36 rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2 py-0.5">
          <Dot color={r.color} />
          <span className="text-muted-foreground">{r.label}</span>
          <span className="ml-auto pl-3 font-semibold tabular-nums">{r.text}</span>
        </p>
      ))}
      {total && (
        <p className="mt-1 flex justify-between border-t pt-1 font-semibold">
          <span>Toplam</span>
          <span className="tabular-nums">{total}</span>
        </p>
      )}
    </div>
  );
}

const LABEL_MAX = 12; // bundan çok sütunda rakamlar üst üste biner → eksen gösterilir

// ─── Tek kaynak: "önce / şimdi" vurgulu sütunlar ───
// Koyu = kıyaslanan son haftalar, orta = önceki haftalar, soluk = daha eskisi.
export function HighlightColumns({
  values,
  axis,
  color,
  span,
  money = false,
  className,
}: {
  values: WeekValues;
  axis: ColumnAxis;
  color: string;
  span: number;
  money?: boolean;
  className?: string;
}) {
  const n = values.length;
  const cols = Math.max(1, Math.round(span / axis.size));
  const shade = (i: number) => (i >= n - cols ? 1 : i >= n - 2 * cols ? 0.5 : 0.2);
  const labelled = n <= LABEL_MAX;
  const fmt = money ? fmtTL : fmtNum;
  const data = values.map((v, i) => ({ v, label: axis.short[i] }));
  return (
    <Fill className={className}>
      <ComposedChart data={data} margin={{ left: 0, right: 0, top: 20, bottom: 0 }} barCategoryGap="14%">
        {!labelled && <CartesianGrid vertical={false} strokeOpacity={0.5} />}
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} minTickGap={10} />
        <YAxis hide={labelled} width={52} tickLine={false} axisLine={false} tickCount={4} tickFormatter={fmtShort} />
        <ChartTooltip
          cursor={{ fill: "var(--muted)", opacity: 0.6 }}
          content={({ active, activeIndex }) => {
            const i = Number(activeIndex);
            const v = values[i];
            if (!active || v === null || v === undefined) return null;
            return <Tip title={axis.full[i]} rows={[{ label: money ? "Ciro" : "Adet", color, text: fmt(v) }]} />;
          }}
        />
        <Bar dataKey="v" radius={[4, 4, 0, 0]} maxBarSize={56} isAnimationActive={false}>
          {data.map((d, i) => (
            <Cell key={d.label} fill={color} fillOpacity={shade(i)} />
          ))}
          {labelled && (
            <LabelList
              dataKey="v"
              position="top"
              fill="var(--foreground)"
              fontSize="0.72rem"
              formatter={(v) => (typeof v === "number" ? fmtShort(v) : "")}
            />
          )}
        </Bar>
      </ComposedChart>
    </Fill>
  );
}

export function ShadeLegend({ color, span }: { color: string; span: number }) {
  const items = [
    { o: 1, t: `Son ${span} hafta` },
    { o: 0.5, t: `Önceki ${span} hafta` },
    { o: 0.2, t: "Daha eskisi" },
  ];
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      {items.map((i) => (
        <span key={i.t} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-xs" style={{ background: color, opacity: i.o }} />
          {i.t}
        </span>
      ))}
    </div>
  );
}

// ─── Yığılmış sütunlar: toplam + hangi platformdan geldiği ───
export interface StackSeries {
  id: string;
  label: string;
  color: string;
  values: WeekValues;
}

export function StackedColumns({
  series,
  axis,
  money = false,
  hideTotals = false,
  className,
}: {
  series: StackSeries[];
  axis: ColumnAxis;
  money?: boolean;
  /** Bazı haftalarda bir platformun kaydı eksikse toplam yanıltır. */
  hideTotals?: boolean;
  className?: string;
}) {
  const fmt = money ? fmtTL : fmtNum;
  const data = axis.short.map((label, w) => ({
    label,
    total: series.reduce((s, x) => s + (x.values[w] ?? 0), 0),
    ...Object.fromEntries(series.map((s, i) => [`s${i}`, s.values[w]])),
  }));
  const labelled = data.length <= LABEL_MAX && !hideTotals;
  return (
    <Fill className={className}>
      <ComposedChart data={data} margin={{ left: 0, right: 0, top: 20, bottom: 0 }} barCategoryGap="18%">
        <CartesianGrid vertical={false} strokeOpacity={0.5} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} minTickGap={10} />
        <YAxis width={52} tickLine={false} axisLine={false} tickCount={4} tickFormatter={fmtShort} />
        <ChartTooltip
          cursor={{ fill: "var(--muted)", opacity: 0.6 }}
          content={({ active, activeIndex }) => {
            const i = Number(activeIndex);
            if (!active || !data[i]) return null;
            return (
              <Tip
                title={axis.full[i]}
                rows={[...series].reverse().map((s) => {
                  const v = s.values[i];
                  return { label: s.label, color: s.color, text: v === null ? "kayıt yok" : fmt(v) };
                })}
                total={hideTotals ? undefined : fmt(data[i].total)}
              />
            );
          }}
        />
        {series.map((s, i) => (
          <Bar
            key={s.id}
            dataKey={`s${i}`}
            stackId="a"
            fill={s.color}
            stroke="var(--card)"
            strokeWidth={1.5}
            maxBarSize={64}
            isAnimationActive={false}
          />
        ))}
        {labelled && (
          <Line dataKey="total" stroke="none" dot={false} activeDot={false} isAnimationActive={false}>
            <LabelList
              dataKey="total"
              position="top"
              offset={6}
              fill="var(--foreground)"
              fontSize="0.78rem"
              fontWeight={600}
              formatter={(v) => (typeof v === "number" && v > 0 ? fmtShort(v) : "")}
            />
          </Line>
        )}
      </ComposedChart>
    </Fill>
  );
}

// ─── Pay halkası ───
export function ShareDonut({
  parts,
  center,
  caption,
}: {
  parts: { label: string; color: string; value: number }[];
  center: string;
  caption: string;
}) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <div className="flex min-h-0 flex-1 items-center gap-5">
      <div className="relative aspect-square h-40 shrink-0 lg:h-full lg:max-h-72 lg:max-w-1/2">
        <ChartContainer config={{}} className="absolute inset-0 aspect-auto size-full">
          <PieChart>
            <Pie
              data={parts}
              dataKey="value"
              nameKey="label"
              innerRadius="66%"
              outerRadius="100%"
              startAngle={90}
              endAngle={-270}
              stroke="var(--card)"
              strokeWidth={3}
              isAnimationActive={false}
            >
              {parts.map((p) => (
                <Cell key={p.label} fill={p.color} />
              ))}
            </Pie>
          </PieChart>
        </ChartContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-lg font-bold 2xl:text-2xl">{center}</span>
          <span className="text-[11px] text-muted-foreground">{caption}</span>
        </div>
      </div>
      <ul className="flex min-w-0 flex-1 flex-col gap-2 text-sm 2xl:gap-3 2xl:text-base">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2">
            <Dot color={p.color} />
            <span className="min-w-0 truncate" title={p.label}>
              {p.label}
            </span>
            <span className="ml-auto pl-2 font-bold tabular-nums">%{((p.value / total) * 100).toFixed(0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── İbreli gösterge: geriliyor / sabit / ilerliyor ───
const GAUGE_MAX = 50; // ±%50'den büyük değişimde ibre sonda durur

export function Gauge({ pct, threshold }: { pct: number | null; threshold: number }) {
  // 0° sol uç (−%50), 180° sağ uç (+%50).
  const angle = (p: number) => ((Math.max(-GAUGE_MAX, Math.min(GAUGE_MAX, p)) + GAUGE_MAX) / (2 * GAUGE_MAX)) * 180;
  const at = (deg: number, r: number) => {
    const a = Math.PI - (deg * Math.PI) / 180;
    return `${(100 + r * Math.cos(a)).toFixed(2)} ${(100 - r * Math.sin(a)).toFixed(2)}`;
  };
  const arc = (from: number, to: number) => `M ${at(from, 82)} A 82 82 0 0 1 ${at(to, 82)}`;
  const lo = angle(-threshold);
  const hi = angle(threshold);
  return (
    <svg viewBox="0 0 200 112" className="size-full" aria-hidden>
      <g fill="none" strokeWidth={20}>
        <path d={arc(0, lo - 1.5)} className="stroke-rose-400" />
        <path d={arc(lo + 1.5, hi - 1.5)} className="stroke-slate-300 dark:stroke-slate-600" />
        <path d={arc(hi + 1.5, 180)} className="stroke-emerald-400" />
      </g>
      {pct !== null && (
        <path
          d={`M ${at(angle(pct), 74)} L 100 100`}
          className="stroke-foreground"
          strokeWidth={5}
          strokeLinecap="round"
        />
      )}
      <circle cx={100} cy={100} r={8} className="fill-foreground" />
    </svg>
  );
}

// ─── Önce / şimdi yatay çubukları ───
export function BeforeAfterBars({
  rows,
  threshold,
  fewBelow,
}: {
  rows: { id: string; label: string; color: string; trend: GrowthTrend | null }[];
  threshold: number;
  /** İki dönemde toplam bundan az satış → "kesin sayma" notu. */
  fewBelow: number;
}) {
  const max = Math.max(1, ...rows.flatMap((r) => (r.trend ? [r.trend.now, r.trend.before] : [])));
  return (
    <ul className="flex flex-1 flex-col gap-5 2xl:gap-9">
      {rows.map((r) => {
        const t = r.trend;
        const none = t && t.now === 0 && t.before === 0;
        return (
          <li key={r.id} className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <Dot color={r.color} />
                <span className="truncate" title={r.label}>
                  {r.label}
                </span>
              </span>
              {t && !none && <VerdictChip trend={t} threshold={threshold} />}
            </div>
            {!t || none ? (
              <p className="text-xs text-muted-foreground">
                {none ? "Bu ürün burada satılmadı." : "Kıyas için en az 4 haftalık kayıt gerekiyor."}
              </p>
            ) : (
              <>
                {[
                  { k: "Önce", v: t.before, o: 0.35 },
                  { k: "Şimdi", v: t.now, o: 1 },
                ].map((b) => (
                  <div key={b.k} className="grid grid-cols-[2.5rem_1fr_2.75rem] items-center gap-2 text-xs">
                    <span className="text-muted-foreground">{b.k}</span>
                    <span className="h-3.5 2xl:h-5">
                      <span
                        className="block h-full min-w-0.5 rounded-r-sm"
                        style={{ width: `${(b.v / max) * 100}%`, background: r.color, opacity: b.o }}
                      />
                    </span>
                    <span className="text-right font-semibold tabular-nums">{fmtNum(b.v)}</span>
                  </div>
                ))}
                {(t.span === 2 || (t.now + t.before) * t.span < fewBelow) && (
                  <p className="text-[11px] text-muted-foreground">
                    {t.span === 2 && "Yeni: son 2 hafta ile önceki 2 hafta"}
                    {(t.now + t.before) * t.span < fewBelow && `${t.span === 2 ? " · " : ""}az satış, kesin sayma`}
                  </p>
                )}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// Listedeki küçük sütunlar.
export function MiniColumns({ values, tone }: { values: WeekValues; tone: "up" | "down" | "flat" }) {
  const max = Math.max(1, ...values.map((v) => v ?? 0));
  return (
    <span className="flex h-7 w-20 shrink-0 items-end gap-0.5" aria-hidden>
      {values.map((v, i) => (
        <span
          key={i}
          className={cn(
            "flex-1 rounded-t-xs",
            i < values.length - 4
              ? "bg-muted-foreground/25"
              : tone === "up"
                ? "bg-emerald-500"
                : tone === "down"
                  ? "bg-rose-500"
                  : "bg-muted-foreground/60",
          )}
          style={{ height: v ? `${Math.max(6, (v / max) * 100)}%` : 0 }}
        />
      ))}
    </span>
  );
}
