"use client";

import { useState } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, XAxis, YAxis } from "recharts";
import {
  AlarmClock,
  Bike,
  CalendarDays,
  Globe,
  HandCoins,
  Pencil,
  Timer,
  TimerReset,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";

import {
  type CourierPay,
  type CourierPerformance as CourierPerformanceData,
  type CourierPerfRow,
  type SlowOrder,
} from "@/actions/komutaPerformance";
import { setDeliveryTargetMin } from "@/actions/settings";
import { type DashboardPeriod } from "@/lib/dashboardPeriods";
import { type OrderSource } from "@/types";
import { cn, formatCurrencyShort } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { EmptyState, PerfStat, fmtInt, fmtMin } from "./shared";
import { StatStrip } from "../KomutaUI";
import { useKomutaFilters } from "../KomutaShell";
import { useKomutaQuery } from "../useKomutaQuery";

type Channel = OrderSource | "all";

// Hedefe göre renk: rahat (hedef−5 altı) yeşil, sınırda mor, aşıyor kırmızı.
function paceClass(avg: number, target: number, kind: "bg" | "text"): string {
  if (avg > target) return kind === "bg" ? "bg-rose-500" : "text-rose-600 dark:text-rose-400";
  if (avg <= target - 5) return kind === "bg" ? "bg-emerald-500" : "text-emerald-600 dark:text-emerald-400";
  return kind === "bg" ? "bg-violet-500" : "text-violet-700 dark:text-violet-300";
}

function minDelta(cur: number | null, prev: number | null) {
  if (cur === null || prev === null) return null;
  const d = Math.round(cur - prev);
  if (d === 0) return { text: "± 0 dk", good: null };
  // Süre düştüyse iyi.
  return { text: `${d < 0 ? "▼" : "▲"} ${Math.abs(d)} dk`, good: d < 0 };
}

// Kurye tablosunda ekran daraldıkça gizlenen sütunlar (td + th aynı sınıf).
const COL = {
  perDay: "hidden md:table-cell",
  pay: "hidden xl:table-cell",
  revenue: "hidden sm:table-cell",
  pace: "hidden lg:table-cell",
  range: "hidden 2xl:table-cell",
  prev: "hidden md:table-cell",
} as const;

const doorAmount = (p: CourierPay) => p.cash + p.card + p.mealCard;
const fmtPerDay = (n: number) => n.toLocaleString("tr-TR", { maximumFractionDigits: 1 });
const pctOf = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);

export function CourierPerformance({
  period,
  channel,
  dayOffset,
}: {
  period: DashboardPeriod;
  channel: Channel;
  dayOffset: number;
}) {
  // Hedef değişince (version) aynı veri yeniden çekilir.
  const [version, setVersion] = useState(0);
  const { refreshKey } = useKomutaFilters();
  const { data } = useKomutaQuery<CourierPerformanceData>("courierPerf", [period, channel, dayOffset], {
    refreshKey: `${refreshKey}.${version}`,
  });
  const isLoading = data === null;
  const [detail, setDetail] = useState<CourierPerfRow | null>(null);

  const t = data?.totals;
  const target = data?.target ?? 35;
  const overPct = t && t.timed > 0 ? (t.overTarget / t.timed) * 100 : 0;
  const overDelta =
    t && t.timed > 0 && t.prevOverTargetPct !== null
      ? (() => {
          const d = Math.round(overPct - t.prevOverTargetPct);
          return d === 0 ? null : { text: `${d > 0 ? "▲" : "▼"} ${Math.abs(d)} puan`, good: d < 0 };
        })()
      : null;

  if (data && t && t.count === 0) {
    return (
      <EmptyState>
        Bu dönemde teslim edilen paket yok.
        {channel === "trendyol" && " Trendyol'da yalnız bizim kuryenin taşıdığı paketler sayılır."}
      </EmptyState>
    );
  }

  const maxScale = Math.max(target + 15, ...(data?.rows.map((r) => r.avg ?? 0) ?? [0])) * 1.1;
  const pay = t?.pay;

  return (
    <div className="flex flex-col gap-4">
      <StatStrip className="grid-cols-2 lg:grid-cols-4">
        <PerfStat
          label="Ortalama teslim"
          icon={Timer}
          value={t?.avg != null ? fmtMin(t.avg) : "—"}
          delta={minDelta(t?.avg ?? null, t?.prevAvg ?? null)}
          sub={data?.prevLabel}
          tone={t?.avg != null ? (t.avg > target ? "bad" : undefined) : undefined}
          isLoading={isLoading}
        />
        <PerfStat
          label="Medyan"
          icon={TimerReset}
          value={t?.median != null ? fmtMin(t.median) : "—"}
          sub="paketlerin yarısı bundan hızlı"
          isLoading={isLoading}
        />
        <PerfStat
          label={`${target} dk'yı aşan`}
          icon={AlarmClock}
          value={`%${overPct.toFixed(0)}`}
          delta={overDelta}
          sub={t ? `${fmtInt(t.overTarget)} paket` : undefined}
          tone={overPct >= 20 ? "bad" : overPct >= 10 ? "warn" : undefined}
          isLoading={isLoading}
          action={<TargetEditor target={target} onSaved={() => setVersion((v) => v + 1)} />}
        />
        <PerfStat
          label="Teslim edilen paket"
          icon={Bike}
          value={fmtInt(t?.count ?? 0)}
          sub={channel === "manual" ? "kendi siparişler" : "Trendyol GO hariç"}
          isLoading={isLoading}
        />
      </StatStrip>

      <StatStrip className="grid-cols-2 lg:grid-cols-4">
        <PerfStat
          label="Günlük ortalama"
          icon={CalendarDays}
          value={t ? `${fmtPerDay(t.count / Math.max(1, t.activeDays))} paket` : "—"}
          sub={t ? `${t.activeDays} günde ${fmtInt(t.count)} paket` : undefined}
          isLoading={isLoading}
        />
        <PerfStat
          label="Taşınan tutar"
          icon={Wallet}
          value={formatCurrencyShort(t?.revenue ?? 0)}
          sub={t && t.count > 0 ? `paket başı ${formatCurrencyShort(t.revenue / t.count)}` : undefined}
          isLoading={isLoading}
        />
        <PerfStat
          label="Kapıda ödeme"
          icon={HandCoins}
          value={pay ? `${fmtInt(pay.doorCount)} paket` : "—"}
          sub={
            pay && t
              ? `%${pctOf(pay.doorCount, t.count)} · ${formatCurrencyShort(doorAmount(pay))}`
              : undefined
          }
          isLoading={isLoading}
        />
        <PerfStat
          label="Online ödeme"
          icon={Globe}
          value={pay ? `${fmtInt(pay.onlineCount)} paket` : "—"}
          sub={
            pay && t ? `%${pctOf(pay.onlineCount, t.count)} · ${formatCurrencyShort(pay.online)}` : undefined
          }
          isLoading={isLoading}
        />
      </StatStrip>

      {/* ─── Kurye karşılaştırması ─── */}
      <Card className="gap-3">
        <CardHeader className="flex flex-row items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <CardTitle>Kurye karşılaştırması</CardTitle>
            <CardDescription>
              Çizgi = {target} dk hedef. Satıra tıkla → gün gün paket, ödeme dağılımı, bölgeler ve en yavaş
              paketler.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">
              {[...Array(4)].map((_, i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : (
            // Ekran daraldıkça ikincil sütunlar gizlenir; hepsi satıra tıklayınca detayda.
            <div className="-mx-4 overflow-x-auto px-4">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b text-xs font-semibold text-muted-foreground">
                    <th className="px-2 py-2 text-left">Kurye</th>
                    <th className="px-2 py-2 text-right">Paket</th>
                    <th className={cn("px-2 py-2 text-right", COL.perDay)}>Günde</th>
                    <th className={cn("px-2 py-2 text-left", COL.pay)}>Kapıda / Online</th>
                    <th className={cn("px-2 py-2 text-right", COL.revenue)}>Tutar</th>
                    <th className="px-2 py-2 text-right">Ortalama</th>
                    <th className={cn("px-2 py-2 text-left", COL.pace)}>Hedefe göre</th>
                    <th className={cn("px-2 py-2 text-right", COL.range)}>En hızlı / yavaş</th>
                    <th className="px-2 py-2 text-right">
                      <span className="sm:hidden">Aşım</span>
                      <span className="hidden sm:inline">Hedef aşımı</span>
                    </th>
                    <th className={cn("px-2 py-2 text-right", COL.prev)}>Önceki</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.rows ?? []).map((r) => {
                    const over = r.timed > 0 ? (r.overTarget / r.timed) * 100 : 0;
                    const d = minDelta(r.avg, r.prevAvg);
                    return (
                      <tr
                        key={r.key}
                        onClick={() => setDetail(r)}
                        className="cursor-pointer border-b border-border/50 transition-colors last:border-0 hover:bg-muted/40"
                      >
                        <td className="px-2 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                              {r.name.charAt(0)}
                            </span>
                            <span className="max-w-28 truncate font-medium sm:max-w-44" title={r.name}>
                              {r.name}
                            </span>
                          </div>
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">
                          <span className="font-semibold">{r.count}</span>
                          {channel === "all" && (r.trendyol > 0 || r.yemeksepeti > 0) && (
                            <span className="block text-[11px] text-muted-foreground">
                              {r.own} kendi · {r.trendyol} TY{r.yemeksepeti > 0 ? ` · ${r.yemeksepeti} YS` : ""}
                            </span>
                          )}
                        </td>
                        <td className={cn("px-2 py-2.5 text-right tabular-nums", COL.perDay)}>
                          {fmtPerDay(r.perDay)}
                          <span className="block text-[11px] text-muted-foreground">{r.activeDays} gün</span>
                        </td>
                        <td className={cn("px-2 py-2.5", COL.pay)}>
                          <PaySplit pay={r.pay} />
                        </td>
                        <td className={cn("px-2 py-2.5 text-right tabular-nums", COL.revenue)}>
                          {formatCurrencyShort(r.revenue)}
                        </td>
                        <td
                          className={cn(
                            "px-2 py-2.5 text-right font-semibold tabular-nums",
                            r.avg !== null ? paceClass(r.avg, target, "text") : "text-muted-foreground",
                          )}
                        >
                          {r.avg !== null ? fmtMin(r.avg) : "—"}
                        </td>
                        <td className={cn("px-2 py-2.5", COL.pace)}>
                          <div className="relative h-2 w-28 rounded-full bg-muted">
                            {r.avg !== null && (
                              <span
                                className={cn("absolute inset-y-0 left-0 rounded-full", paceClass(r.avg, target, "bg"))}
                                style={{ width: `${Math.min(100, (r.avg / maxScale) * 100)}%` }}
                              />
                            )}
                            <span
                              className="absolute -top-1 h-4 w-0.5 rounded bg-foreground/70"
                              style={{ left: `${(target / maxScale) * 100}%` }}
                            />
                          </div>
                        </td>
                        <td className={cn("px-2 py-2.5 text-right tabular-nums text-muted-foreground", COL.range)}>
                          {r.fastest !== null && r.slowest !== null
                            ? `${Math.round(r.fastest)} / ${Math.round(r.slowest)} dk`
                            : "—"}
                        </td>
                        <td className="px-2 py-2.5 text-right">
                          <span
                            className={cn(
                              "rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums",
                              over >= 20
                                ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400"
                                : over >= 10
                                  ? "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400"
                                  : "bg-muted text-muted-foreground",
                            )}
                          >
                            %{over.toFixed(0)}
                          </span>
                        </td>
                        <td className={cn("px-2 py-2.5 text-right text-xs tabular-nums", COL.prev)}>
                          {d ? (
                            <span
                              className={cn(
                                "font-medium",
                                d.good === true && "text-emerald-600 dark:text-emerald-400",
                                d.good === false && "text-rose-600 dark:text-rose-400",
                                d.good === null && "text-muted-foreground",
                              )}
                            >
                              {d.text}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">yeni</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {data?.unassigned && (
                    <tr className="text-muted-foreground">
                      <td className="px-2 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-dashed text-xs">
                            ?
                          </span>
                          <span className="min-w-0">
                            Kurye adı yok
                            {/* colSpan, gizlenen sütunlarla kayar → açıklama ad hücresinde. */}
                            <span className="block max-w-44 text-[11px] leading-snug sm:max-w-64">
                              Kurye seçilmeden teslim edilmiş ya da süresi Trendyol kaydından alınmış paketler
                            </span>
                          </span>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{data.unassigned.count}</td>
                      <td className={COL.perDay} />
                      <td className={COL.pay} />
                      <td className={COL.revenue} />
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {data.unassigned.avg !== null ? fmtMin(data.unassigned.avg) : "—"}
                      </td>
                      <td className={COL.pace} />
                      <td className={COL.range} />
                      <td />
                      <td className={COL.prev} />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-5">
        <HourlyChart
          className="min-w-0 xl:col-span-3"
          hourly={data?.hourly ?? []}
          target={target}
          isLoading={isLoading}
        />
        <Distribution
          className="min-w-0 xl:col-span-2"
          buckets={data?.buckets ?? []}
          total={t?.count ?? 0}
          target={target}
          isLoading={isLoading}
        />
      </div>

      <SlowOrdersCard orders={data?.slowOrders ?? []} target={target} isLoading={isLoading} showCourier />

      <p className="text-xs text-muted-foreground">
        Süre = sipariş alındığı an → kurye &quot;teslim ettim&quot; dediği an. Trendyol&apos;da yalnız bizim
        kuryenin taşıdığı paketler sayılır (Trendyol GO hariç). Kapıda = kuryenin elden aldığı (nakit, kart,
        kapıda yemek kartı); online = uygulamada ödenen ve IBAN. Günlük ortalama, kuryenin paket attığı
        günlere bölünür.
        {t && t.count > t.timed &&
          ` ${fmtInt(t.count - t.timed)} paketin süresi kayıtlı değil; paket ve tutara sayıldı, süre hesabına girmedi.`}
        {data && data.excluded > 0 &&
          ` 180 dakikayı aşan ${data.excluded} kayıt hatalı sayılıp hesaptan çıkarıldı.`}
      </p>

      <CourierDetailDialog
        row={detail}
        target={target}
        seriesUnit={data?.seriesUnit ?? "day"}
        onClose={() => setDetail(null)}
      />
    </div>
  );
}

// ─── Kapıda / online oran çubuğu ─────────────────────────────────────────────
function PaySplit({ pay }: { pay: CourierPay }) {
  const total = pay.doorCount + pay.onlineCount;
  const door = pctOf(pay.doorCount, total);
  return (
    <div className="w-32">
      <div className="flex h-2 overflow-hidden rounded-full bg-muted">
        <span className="bg-amber-500" style={{ width: `${door}%` }} />
        <span className="bg-sky-500" style={{ width: `${total ? 100 - door : 0}%` }} />
      </div>
      <span className="mt-1 block text-[11px] tabular-nums text-muted-foreground">
        {pay.doorCount} kapıda · {pay.onlineCount} online
      </span>
    </div>
  );
}

// ─── Hedef süresi düzenleme ──────────────────────────────────────────────────
function TargetEditor({ target, onSaved }: { target: number; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(String(target));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    const res = await setDeliveryTargetMin(Number(value));
    setSaving(false);
    if (!res.ok) {
      toast.error(res.error ?? "Kaydedilemedi");
      return;
    }
    toast.success(`Teslim hedefi ${Math.round(Number(value))} dk olarak kaydedildi`);
    setOpen(false);
    onSaved();
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setValue(String(target));
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Teslim hedefini değiştir"
        >
          <Pencil className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64" align="end">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          className="flex flex-col gap-3"
        >
          <div className="space-y-1.5">
            <Label htmlFor="delivery-target">Teslim hedefi (dakika)</Label>
            <Input
              id="delivery-target"
              type="number"
              inputMode="numeric"
              min={10}
              max={120}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <p className="text-[11px] text-muted-foreground">
              Sipariş alındıktan sonra bu süreyi aşan teslimler &quot;geç&quot; sayılır.
            </p>
          </div>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? "Kaydediliyor…" : "Kaydet"}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

// ─── Saate göre ortalama süre ────────────────────────────────────────────────
const hourConfig = { avg: { label: "Ortalama", color: "#8b5cf6" } } satisfies ChartConfig;

function HourlyChart({
  hourly,
  target,
  isLoading,
  className,
}: {
  hourly: { hour: number; avg: number; count: number }[];
  target: number;
  isLoading: boolean;
  className?: string;
}) {
  const data = hourly.map((h) => ({ ...h, label: `${String(h.hour).padStart(2, "0")}:00` }));
  const worst = hourly.reduce<{ hour: number; avg: number } | null>(
    (w, h) => (h.count >= 3 && (!w || h.avg > w.avg) ? h : w),
    null,
  );
  const yMax = Math.max(target + 10, ...hourly.map((h) => h.avg));
  return (
    <Card className={cn("gap-3", className)}>
      <CardHeader>
        <CardTitle>Saate göre ortalama süre (dk)</CardTitle>
        <CardDescription>
          {worst && worst.avg > target
            ? `En yavaş saat ${String(worst.hour).padStart(2, "0")}:00 (${worst.avg} dk). Kırmızı = hedef üstü.`
            : "Siparişin alındığı saate göre. Kırmızı = hedef üstü."}
        </CardDescription>
      </CardHeader>
      <CardContent className="px-2 sm:px-4">
        {isLoading ? (
          <Skeleton className="h-48 w-full sm:h-56" />
        ) : (
          <ChartContainer config={hourConfig} className="aspect-auto h-48 w-full sm:h-56">
            <BarChart data={data} margin={{ left: 0, right: 8, top: 16, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" strokeOpacity={0.5} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} minTickGap={8} />
              <YAxis tickLine={false} axisLine={false} fontSize={11} width={28} domain={[0, Math.ceil(yMax / 5) * 5]} />
              <ChartTooltip
                cursor={{ fill: "var(--muted)", opacity: 0.5 }}
                content={
                  <ChartTooltipContent
                    hideIndicator
                    formatter={(v, _n, item) => (
                      <span className="tabular-nums">
                        {v} dk · {(item.payload as { count: number }).count} paket
                      </span>
                    )}
                  />
                }
              />
              <ReferenceLine
                y={target}
                stroke="var(--foreground)"
                strokeOpacity={0.6}
                strokeDasharray="4 3"
                label={{ value: `hedef ${target} dk`, position: "insideTopRight", fontSize: 10, fill: "var(--muted-foreground)" }}
              />
              <Bar dataKey="avg" radius={[4, 4, 0, 0]}>
                {data.map((d) => (
                  <Cell key={d.hour} fill={d.avg > target ? "#f43f5e" : "var(--color-avg)"} fillOpacity={d.avg > target ? 0.9 : 0.55} />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Süre dağılımı ───────────────────────────────────────────────────────────
function Distribution({
  buckets,
  total,
  target,
  isLoading,
  className,
}: {
  buckets: { label: string; from: number; to: number | null; count: number }[];
  total: number;
  target: number;
  isLoading: boolean;
  className?: string;
}) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  return (
    <Card className={cn("gap-3", className)}>
      <CardHeader>
        <CardTitle>Süre dağılımı</CardTitle>
        <CardDescription>{fmtInt(total)} paket · kırmızı = hedefi aşan aralık</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-48 w-full sm:h-56" />
        ) : (
          <ul className="flex flex-col gap-3">
            {buckets.map((b) => {
              const late = b.from >= target;
              const partial = !late && b.to !== null && b.to > target;
              return (
                <li key={b.label} className="grid grid-cols-[4.5rem_1fr_4rem] items-center gap-2 text-sm sm:grid-cols-[5.5rem_1fr_4.5rem] sm:gap-3">
                  <span className="text-muted-foreground">{b.label}</span>
                  <div className="h-3.5 overflow-hidden rounded bg-muted">
                    <div
                      className={cn(
                        "h-full rounded",
                        late ? "bg-rose-500" : partial ? "bg-amber-500" : "bg-violet-500",
                      )}
                      style={{ width: `${(b.count / max) * 100}%` }}
                    />
                  </div>
                  <span className="text-right tabular-nums">
                    {b.count}
                    <span className="ml-1 text-xs text-muted-foreground">
                      %{total ? Math.round((b.count / total) * 100) : 0}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

// ─── En yavaş paketler ───────────────────────────────────────────────────────
function SlowOrdersCard({
  orders,
  target,
  isLoading,
  showCourier,
  bare,
}: {
  orders: SlowOrder[];
  target: number;
  isLoading: boolean;
  showCourier?: boolean;
  bare?: boolean;
}) {
  const list = isLoading ? (
    <div className="space-y-2">
      {[...Array(4)].map((_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  ) : orders.length === 0 ? (
    <p className="text-sm text-muted-foreground">Kayıt yok.</p>
  ) : (
    <ul className="divide-y">
      {orders.map((o) => {
        const inner = (
          <>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-sm",
                    o.channel === "own" ? "bg-blue-500" : o.channel === "yemeksepeti" ? "bg-red-500" : "bg-orange-500",
                  )}
                />
                <span className="shrink-0">#{o.orderNumber}</span>
                {showCourier && o.courier && (
                  <span className="truncate font-normal text-muted-foreground">· {o.courier}</span>
                )}
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">
                {o.when}
                {o.district ? ` · ${o.district}` : ""}
              </span>
            </span>
            <span
              className={cn(
                "shrink-0 text-sm font-semibold tabular-nums",
                o.minutes > target ? "text-rose-600 dark:text-rose-400" : "text-foreground",
              )}
            >
              {Math.round(o.minutes)} dk
            </span>
          </>
        );
        const cls = "flex items-center justify-between gap-3 py-2";
        return (
          <li key={`${o.channel}-${o.orderNumber}`}>
            {o.id && o.channel === "own" ? (
              <Link href={`/orders/${o.id}`} className={cn(cls, "rounded transition-colors hover:bg-muted/40")}>
                {inner}
              </Link>
            ) : (
              <div className={cls}>{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );

  if (bare) return list;
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>En uzun süren teslimler</CardTitle>
        <CardDescription>Bu dönemin en yavaş paketleri. Kendi siparişe tıkla → sipariş detayı.</CardDescription>
      </CardHeader>
      <CardContent>{list}</CardContent>
    </Card>
  );
}

// ─── Kurye detayı ────────────────────────────────────────────────────────────
const seriesConfig = { avg: { label: "Ortalama", color: "#8b5cf6" } } satisfies ChartConfig;
const countConfig = { count: { label: "Paket", color: "#0ea5e9" } } satisfies ChartConfig;

function MiniStat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border p-2.5">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="text-base font-semibold tabular-nums">{value}</p>
      {sub && <p className="text-[11px] text-muted-foreground">{sub}</p>}
    </div>
  );
}

function PayBreakdown({ pay }: { pay: CourierPay }) {
  const total = doorAmount(pay) + pay.online;
  const parts = [
    { label: "Nakit", amount: pay.cash, cls: "bg-amber-500" },
    { label: "Kart", amount: pay.card, cls: "bg-orange-500" },
    { label: "Yemek kartı (kapıda)", amount: pay.mealCard, cls: "bg-rose-400" },
    { label: "Online", amount: pay.online, cls: "bg-sky-500" },
  ].filter((p) => p.amount > 0);
  return (
    <div>
      <p className="mb-2 text-xs font-medium text-muted-foreground">
        Ödeme · {pay.doorCount} kapıda ({formatCurrencyShort(doorAmount(pay))}) · {pay.onlineCount} online (
        {formatCurrencyShort(pay.online)})
      </p>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-muted">
        {parts.map((p) => (
          <span key={p.label} className={p.cls} style={{ width: `${pctOf(p.amount, total)}%` }} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <span className={cn("size-2 rounded-sm", p.cls)} />
            <span className="text-muted-foreground">{p.label}</span>
            <span className="font-medium tabular-nums">{formatCurrencyShort(p.amount)}</span>
            <span className="text-muted-foreground tabular-nums">%{pctOf(p.amount, total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CourierDetailDialog({
  row,
  target,
  seriesUnit,
  onClose,
}: {
  row: CourierPerfRow | null;
  target: number;
  seriesUnit: "hour" | "day";
  onClose: () => void;
}) {
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        {row && (
          <>
            <DialogHeader>
              <DialogTitle className="pr-6">{row.name}</DialogTitle>
              <DialogDescription>
                {row.count} paket
                {row.avg !== null && ` · ortalama ${fmtMin(row.avg)}`}
                {row.median !== null && ` · medyan ${fmtMin(row.median)}`}
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <MiniStat label="Paket" value={fmtInt(row.count)} />
              <MiniStat label="Günde" value={fmtPerDay(row.perDay)} sub={`${row.activeDays} gün çalıştı`} />
              <MiniStat label="Tutar" value={formatCurrencyShort(row.revenue)} />
              <MiniStat
                label="Paket başı"
                value={formatCurrencyShort(row.count ? row.revenue / row.count : 0)}
              />
              {/* Dar ekranda tabloda gizlenen sütunlar burada */}
              <MiniStat
                label="En hızlı / yavaş"
                value={
                  row.fastest !== null && row.slowest !== null
                    ? `${Math.round(row.fastest)} / ${Math.round(row.slowest)} dk`
                    : "—"
                }
              />
              <MiniStat
                label={`${target} dk'yı aşan`}
                value={`%${row.timed > 0 ? Math.round((row.overTarget / row.timed) * 100) : 0}`}
                sub={`${fmtInt(row.overTarget)} paket`}
              />
              <MiniStat
                label="Önceki dönem ort."
                value={row.prevAvg !== null ? fmtMin(row.prevAvg) : "—"}
                sub={minDelta(row.avg, row.prevAvg)?.text}
              />
            </div>

            <PayBreakdown pay={row.pay} />

            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                {seriesUnit === "hour" ? "Saat saat paket sayısı" : "Gün gün paket sayısı"}
              </p>
              <ChartContainer config={countConfig} className="aspect-auto h-40 w-full">
                <BarChart data={row.series} margin={{ left: 0, right: 8, top: 12, bottom: 0 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" strokeOpacity={0.5} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} minTickGap={12} />
                  <YAxis tickLine={false} axisLine={false} fontSize={11} width={28} allowDecimals={false} />
                  <ChartTooltip
                    cursor={{ fill: "var(--muted)", opacity: 0.5 }}
                    content={
                      <ChartTooltipContent
                        hideIndicator
                        formatter={(v) => <span className="tabular-nums">{v} paket</span>}
                      />
                    }
                  />
                  <Bar dataKey="count" radius={[4, 4, 0, 0]} fill="var(--color-count)" fillOpacity={0.7} />
                </BarChart>
              </ChartContainer>
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">Teslimat yaptığı bölgeler</p>
              {row.regions.length === 0 ? (
                <p className="text-sm text-muted-foreground">Bölge bilgisi yok.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {row.regions.map((g) => (
                    <li key={g.name} className="grid grid-cols-[minmax(0,8rem)_1fr_auto] items-center gap-3 text-sm">
                      <span className="truncate">{g.name}</span>
                      <div className="h-2.5 overflow-hidden rounded bg-muted">
                        <div
                          className="h-full rounded bg-violet-500"
                          style={{ width: `${(g.count / row.regions[0].count) * 100}%` }}
                        />
                      </div>
                      <span className="text-right text-xs tabular-nums text-muted-foreground">
                        <span className="font-semibold text-foreground">{g.count}</span> paket
                        {g.avg !== null && (
                          <span className={cn("ml-1.5", g.avg > target && "text-rose-600 dark:text-rose-400")}>
                            · {g.avg} dk
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                {seriesUnit === "hour" ? "Saat saat ortalama süre (dk)" : "Gün gün ortalama süre (dk)"}
              </p>
              <ChartContainer config={seriesConfig} className="aspect-auto h-48 w-full">
                <BarChart data={row.series} margin={{ left: 0, right: 8, top: 12, bottom: 0 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" strokeOpacity={0.5} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} minTickGap={12} />
                  <YAxis tickLine={false} axisLine={false} fontSize={11} width={28} />
                  <ChartTooltip
                    cursor={{ fill: "var(--muted)", opacity: 0.5 }}
                    content={
                      <ChartTooltipContent
                        hideIndicator
                        formatter={(v, _n, item) => (
                          <span className="tabular-nums">
                            {v} dk · {(item.payload as { count: number }).count} paket
                          </span>
                        )}
                      />
                    }
                  />
                  <ReferenceLine y={target} stroke="var(--foreground)" strokeOpacity={0.6} strokeDasharray="4 3" />
                  <Bar dataKey="avg" radius={[4, 4, 0, 0]}>
                    {row.series.map((d) => (
                      <Cell
                        key={d.label}
                        fill={d.avg !== null && d.avg > target ? "#f43f5e" : "var(--color-avg)"}
                        fillOpacity={d.avg !== null && d.avg > target ? 0.9 : 0.55}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ChartContainer>
            </div>

            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">En uzun süren teslimleri</p>
              <SlowOrdersCard orders={row.slowOrders} target={target} isLoading={false} bare />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
