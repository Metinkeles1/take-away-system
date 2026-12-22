"use client";

import { useMemo, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { CircleHelp, Gauge as GaugeIcon, Grid2x2, LayoutGrid, List, Package, Rows3, Store, TrendingUp } from "lucide-react";

import { type GrowthSource, type KomutaGrowth } from "@/actions/komutaGrowth";
import { growthTrend, groupWeeks, recentTurn, sumWeeks, type WeekValues } from "@/lib/dashboard/growth";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useKomutaFilters } from "../KomutaShell";
import { Segmented } from "../KomutaUI";
import { useKomutaQuery } from "../useKomutaQuery";
import { HighlightColumns, ShadeLegend, StackedColumns } from "./charts";
import { movers, productRows, type ProductRow } from "./movers";
import { ProductDetail } from "./ProductDetail";
import { ProductMap, ProductMovers, ProductTable } from "./ProductViews";
import { SummaryTab } from "./SummaryTab";
import { WhyTab, defaultWhySource } from "./WhyTab";
import {
  Dot,
  PLATFORM_COLOR,
  Panel,
  VerdictChip,
  fmtNum,
  fmtTL,
  pctText,
  sourceColors,
  type ColumnAxis,
} from "./shared";

type Tab = "ozet" | "neden" | "platform" | "isletme" | "urun";
type Range = "12" | "26" | "ay";
type Metric = "orders" | "revenue";
type ProductView = "harita" | "tablo" | "degisim" | "detay";

const TABS: { id: Tab; label: string; icon: React.ElementType }[] = [
  { id: "ozet", label: "Özet", icon: GaugeIcon },
  { id: "neden", label: "Neden?", icon: CircleHelp },
  { id: "platform", label: "Platformlar", icon: LayoutGrid },
  { id: "isletme", label: "İşletmeler", icon: Store },
  { id: "urun", label: "Ürünler", icon: Package },
];

const PRODUCT_VIEWS: { id: ProductView; label: string; icon: React.ElementType }[] = [
  { id: "harita", label: "Harita", icon: Grid2x2 },
  { id: "tablo", label: "Renk tablosu", icon: Rows3 },
  { id: "degisim", label: "Artan / azalan", icon: TrendingUp },
  { id: "detay", label: "Ürün detayı", icon: List },
];

// weeks: gösterilen hafta, size: bir sütundaki hafta sayısı.
const RANGES: { id: Range; label: string; weeks: number; size: number }[] = [
  { id: "12", label: "12 hafta", weeks: 12, size: 1 },
  { id: "26", label: "6 ay", weeks: 26, size: 1 },
  { id: "ay", label: "Tümü", weeks: 40, size: 4 },
];
const THRESHOLD = 10; // toplam sipariş/ciroda bu oranı (%) aşan değişim ilerleme/gerileme
const FEW_ORDERS = 100; // iki dönemde toplam bundan az sipariş → sonuç kesin değil

const DAY = 86_400_000;
const dayMonth = (ms: number) =>
  new Date(ms).toLocaleDateString("tr-TR", { day: "numeric", month: "short", timeZone: "Europe/Istanbul" });

// Bir platform/işletme: tek bakışta durum + "önce / şimdi" sütunları.
function SourcePanel({
  name,
  color,
  source,
  metric,
  axis,
  view,
  className,
  children,
}: {
  name: string;
  color: string;
  source: Pick<GrowthSource, "orders" | "revenue">;
  metric: Metric;
  axis: ColumnAxis;
  view: (v: WeekValues) => WeekValues;
  className?: string;
  children?: React.ReactNode;
}) {
  const money = metric === "revenue";
  const t = growthTrend(source[metric]);
  const o = growthTrend(source.orders);
  const fmt = money ? fmtTL : fmtNum;
  const turn = recentTurn(source[metric]);
  const few = !!o && (o.now + o.before) * o.span < FEW_ORDERS;
  return (
    <Panel className={className}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-2 font-semibold">
          <Dot color={color} />
          <span className="truncate">{name}</span>
        </h3>
        <VerdictChip trend={t} threshold={THRESHOLD} />
      </div>
      {t ? (
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className="text-lg text-muted-foreground">{fmt(t.before)}</span>
          <span className="text-muted-foreground" aria-label="şimdi">
            →
          </span>
          <span className="text-2xl font-bold tracking-tight">{fmt(t.now)}</span>
          <span className="text-xs text-muted-foreground">
            haftalık {money ? "ciro" : "sipariş"} ortalaması{few && " · az sipariş, kesin sayma"}
          </span>
        </div>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">Kıyas için en az 4 haftalık kayıt gerekiyor.</p>
      )}
      {turn && (
        <p
          className={cn(
            "mt-1.5 rounded-md px-2 py-1 text-xs font-medium",
            turn === "down"
              ? "bg-rose-50 text-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
              : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300",
          )}
        >
          {turn === "down" ? "▼ Dikkat: 2 haftadır üst üste düşüyor" : "▲ 2 haftadır üst üste artıyor"}, son hafta{" "}
          {fmt(source[metric].at(-1) ?? 0)}
        </p>
      )}
      <HighlightColumns
        values={view(source[metric])}
        axis={axis}
        color={color}
        span={t?.span ?? 2}
        money={money}
        className="mt-2"
      />
      <div className="mt-1.5 lg:[@media(max-height:720px)]:hidden">
        <ShadeLegend color={color} span={t?.span ?? 2} />
      </div>
      {children}
    </Panel>
  );
}

function MoverColumn({
  title,
  rows,
  up,
  onPick,
}: {
  title: string;
  rows: ProductRow[];
  up: boolean;
  onPick: (key: string) => void;
}) {
  return (
    <div className="min-w-0">
      <p className={cn("text-xs font-semibold", up ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400")}>
        {up ? "▲" : "▼"} {title}
      </p>
      {rows.length === 0 && <p className="mt-1 text-xs text-muted-foreground">Belirgin değişen yok</p>}
      <ul className="mt-1">
        {rows.slice(0, 4).map((r) => (
          <li key={r.p.key}>
            <button
              type="button"
              onClick={() => onPick(r.p.key)}
              title={`${r.p.name} — grafiğini aç`}
              className="flex w-full items-baseline justify-between gap-2 rounded px-1 py-0.5 text-left text-sm hover:bg-muted"
            >
              <span className="truncate">{r.p.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {fmtNum(r.t.before)} → <b className="text-foreground">{fmtNum(r.t.now)}</b>{" "}
                {r.t.pct === null ? "yeni" : pctText(r.t.pct)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function KomutaGrowthPanel() {
  const { refreshKey } = useKomutaFilters();
  const { data, error } = useKomutaQuery<KomutaGrowth>("growth", [], { refreshKey, global: true });
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = TABS.find((t) => t.id === params.get("g"))?.id ?? "ozet";
  const [range, setRange] = useState<Range>("12");
  const [metric, setMetric] = useState<Metric>("orders");
  const [picked, setPicked] = useState<string | null>(null);
  const [productView, setProductView] = useState<ProductView>("harita");
  const [scope, setScope] = useState("all");
  const [whyPicked, setWhyPicked] = useState<string | null>(null);

  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params.toString());
    if (t === "ozet") next.delete("g");
    else next.set("g", t);
    const qs = next.toString();
    window.history.replaceState(null, "", `${pathname}${qs ? `?${qs}` : ""}`);
  };

  const { weeks, size } = RANGES.find((r) => r.id === range)!;
  const view = useMemo(() => (v: WeekValues) => groupWeeks(v.slice(-weeks), size), [weeks, size]);
  const sourceIds = useMemo(
    () => (scope === "all" ? (data?.sources ?? []).map((s) => s.id) : [scope]),
    [data, scope],
  );
  const axis = useMemo<ColumnAxis>(() => {
    const starts = (data?.weeks ?? []).slice(-weeks).filter((_, i) => i % size === 0);
    return {
      short: starts.map(dayMonth),
      full: starts.map((s) => `${dayMonth(s)} – ${dayMonth(s + size * 7 * DAY - DAY)}`),
      size,
    };
  }, [data, weeks, size]);

  if (!data) {
    // Hata şeridini ("Tekrar dene") çerçeve gösterir.
    return error ? null : (
      <div className="flex min-h-96 flex-1 flex-col gap-4">
        <Skeleton className="h-8 w-80" />
        <Skeleton className="w-full flex-1" />
      </div>
    );
  }

  const money = metric === "revenue";
  const accounts = data.sources.filter((s) => s.platform === "trendyol");
  const platforms = (["own", "trendyol", "yemeksepeti"] as const).flatMap((p) => {
    const list = data.sources.filter((s) => s.platform === p);
    if (list.length === 0) return [];
    return [
      {
        id: p,
        name: p === "trendyol" ? "Trendyol" : list[0].name,
        color: PLATFORM_COLOR[p],
        orders: sumWeeks(list.map((s) => s.orders)),
        revenue: sumWeeks(list.map((s) => s.revenue)),
      },
    ];
  });
  // Ciro kaydı sipariş kaydından geç başlıyorsa o haftaların toplamı eksiktir.
  const gaps = (v: WeekValues) => view(v).filter((x) => x === null).length;
  const missingRevenue = money && platforms.some((p) => gaps(p.revenue) > gaps(p.orders));
  const colors = sourceColors(data.sources);
  const whySource = whyPicked ?? defaultWhySource(data);
  const pickProduct = (key: string) => {
    setPicked(key);
    setProductView("detay");
    setTab("urun");
  };

  const rangePicker = <Segmented ariaLabel="Zaman aralığı" value={range} onChange={setRange} options={RANGES} />;
  const scopePicker = (
    <Select value={scope} onValueChange={setScope}>
      <SelectTrigger size="sm" className="h-8 w-44 text-xs" aria-label="Platform">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">Tüm platformlar</SelectItem>
        {data.sources.map((s) => (
          <SelectItem key={s.id} value={s.id}>
            {s.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented ariaLabel="Görünüm" className="max-w-full overflow-x-auto" value={tab} onChange={setTab} options={TABS} />
        <span className="hidden flex-1 lg:block" />
        {/* Bu satırdaki düğmeler görünüm değişince yer değiştirmesin: ürün
            görünümlerine özel seçimler (platform, zaman aralığı) kartın içinde. */}
        {tab === "urun" && (
          <Segmented
            ariaLabel="Ürün görünümü"
            value={productView}
            onChange={setProductView}
            options={PRODUCT_VIEWS}
            className="max-w-full overflow-x-auto"
          />
        )}
        {/* Özet, harita ve tablo hep "son 4 ↔ önceki 4 hafta" → aralık seçimi yok. */}
        {(tab === "platform" || tab === "isletme") && rangePicker}
        {tab === "neden" && (
          <Segmented
            ariaLabel="Kaynak"
            value={whySource}
            onChange={setWhyPicked}
            options={data.sources.map((s) => ({ id: s.id, label: s.name }))}
            className="max-w-full overflow-x-auto"
          />
        )}
        {tab !== "urun" && tab !== "neden" && (
          <Segmented
            ariaLabel="Ölçü"
            value={metric}
            onChange={setMetric}
            options={[
              { id: "orders", label: "Sipariş" },
              { id: "revenue", label: "Ciro" },
            ]}
          />
        )}
      </div>

      {/* Geniş ekranda her sekme ekrana sığar, kaydırma çıkmaz. */}
      <div className="min-h-0 flex-1 lg:overflow-hidden">
        {tab === "ozet" && (
          <SummaryTab
            data={data}
            colors={colors}
            metric={metric}
            threshold={THRESHOLD}
            onSource={(id) => {
              setWhyPicked(id);
              setTab("neden");
            }}
            onProduct={pickProduct}
          />
        )}

        {tab === "neden" && <WhyTab data={data} sourceId={whySource} onProduct={pickProduct} />}

        {tab === "platform" && (
          <div className="grid gap-3 lg:h-full lg:grid-cols-3 lg:grid-rows-2">
            <Panel className="lg:col-span-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">
                  Toplam {money ? "ciro" : "sipariş"}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {size === 1 ? "her sütun bir hafta" : "her sütun 4 hafta"}
                    {missingRevenue && " · Trendyol cirosu 26 Ağustos'tan beri kayıtlı, öncesi eksik"}
                  </span>
                </h3>
                <div className="flex gap-3 text-xs text-muted-foreground">
                  {platforms.map((p) => (
                    <span key={p.id} className="flex items-center gap-1.5">
                      <Dot color={p.color} />
                      {p.name}
                    </span>
                  ))}
                </div>
              </div>
              <StackedColumns
                series={platforms.map((p) => ({ id: p.id, label: p.name, color: p.color, values: view(p[metric]) }))}
                axis={axis}
                money={money}
                hideTotals={missingRevenue}
                className="mt-2"
              />
            </Panel>
            {platforms.map((p) => (
              <SourcePanel key={p.id} name={p.name} color={p.color} source={p} metric={metric} axis={axis} view={view} />
            ))}
          </div>
        )}

        {tab === "isletme" && (
          <div className="grid gap-3 lg:h-full lg:auto-cols-fr lg:grid-flow-col">
            {accounts.map((a) => {
              const rows = productRows(data, [a.id]);
              return (
                <SourcePanel
                  key={a.id}
                  name={a.name}
                  color={colors[a.id]}
                  source={a}
                  metric={metric}
                  axis={axis}
                  view={view}
                >
                  <div className="mt-2 grid shrink-0 gap-x-6 gap-y-3 border-t pt-2 sm:grid-cols-2 lg:min-h-32">
                    <MoverColumn title="Bu işletmede artan ürünler" rows={movers(rows, "up")} up onPick={pickProduct} />
                    <MoverColumn
                      title="Bu işletmede azalan ürünler"
                      rows={movers(rows, "down")}
                      up={false}
                      onPick={pickProduct}
                    />
                  </div>
                </SourcePanel>
              );
            })}
          </div>
        )}

        {tab === "urun" && productView === "harita" && (
          <ProductMap data={data} sourceIds={sourceIds} picker={scopePicker} onPick={pickProduct} />
        )}
        {tab === "urun" && productView === "tablo" && (
          <ProductTable data={data} colors={colors} onPick={pickProduct} />
        )}
        {tab === "urun" && productView === "degisim" && (
          <ProductMovers data={data} sourceIds={sourceIds} picker={scopePicker} onPick={pickProduct} />
        )}
        {tab === "urun" && productView === "detay" && (
          <ProductDetail
            data={data}
            colors={colors}
            view={view}
            axis={axis}
            rangePicker={rangePicker}
            picked={picked}
            onPick={setPicked}
          />
        )}
      </div>
    </div>
  );
}
