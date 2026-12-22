"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { type KomutaGrowth } from "@/actions/komutaGrowth";
import { cn } from "@/lib/utils";
import { PRODUCT_THRESHOLD, movers, productRows, type ProductRow } from "./movers";
import { Dot, Panel, fmtNum, pctText } from "./shared";
import { squarify, type Box } from "./treemap";

// Ürünlere üç farklı bakış: harita, renk tablosu, artan/azalan çubukları.
// Üçü de bulunduğu alanı ölçer ve sığdığı kadar ürün gösterir (kaydırma yok).

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

const STRONG = 75; // bu oranı (%) aşan değişim koyu renk
const SAME = 5; // bunun altı "aynı" sayılır
const HEAT = {
  down3: "bg-rose-700 text-white",
  down2: "bg-rose-300 text-rose-950",
  down1: "bg-rose-100 text-rose-950",
  same: "bg-amber-50 text-amber-950 ring-1 ring-inset ring-amber-200",
  up1: "bg-emerald-100 text-emerald-950",
  up2: "bg-emerald-300 text-emerald-950",
  up3: "bg-emerald-700 text-white",
  // Az satan ürünün yüzdesi yanıltır → renk verilmez.
  few: "bg-muted/50 text-muted-foreground ring-1 ring-inset ring-border",
};

function heat(r: ProductRow): string {
  if (!r.solid) return HEAT.few;
  const pct = r.t.pct ?? Infinity;
  if (Math.abs(pct) < SAME) return HEAT.same;
  const level = Math.abs(pct) >= STRONG ? 3 : Math.abs(pct) >= PRODUCT_THRESHOLD ? 2 : 1;
  return HEAT[`${pct > 0 ? "up" : "down"}${level}`];
}

/** Kısa: "▲ %56" — dar yerler için. */
function change(r: ProductRow): string {
  const pct = r.t.pct;
  if (pct === null) return "yeni";
  if (Math.abs(pct) < SAME) return "aynı";
  return `${pct > 0 ? "▲" : "▼"} %${Math.abs(pct).toFixed(0)}`;
}
/** Cümle gibi: "▲ %56 arttı". */
function changeWords(r: ProductRow): string {
  const pct = r.t.pct;
  if (pct === null) return "Yeni satılıyor";
  if (Math.abs(pct) < SAME) return "Değişmedi";
  return `${change(r)} ${pct > 0 ? "arttı" : "azaldı"}`;
}
const describe = (r: ProductRow) =>
  `${r.p.name}: haftada ${fmtNum(r.t.before)} → ${fmtNum(r.t.now)} adet, ${changeWords(r)}${r.solid ? "" : " (az satış, kesin sayma)"}`;

function HeatLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span className="flex items-center gap-1.5">
        Azalıyor
        <span className="flex gap-0.5" aria-hidden>
          {[HEAT.down3, HEAT.down2, HEAT.down1, HEAT.same, HEAT.up1, HEAT.up2, HEAT.up3].map((c) => (
            <span key={c} className={cn("h-3.5 w-5 rounded-xs", c)} />
          ))}
        </span>
        Artıyor
      </span>
      <span className="flex items-center gap-1.5">
        <span className={cn("h-3.5 w-5 rounded-xs", HEAT.few)} aria-hidden />
        Az satış
      </span>
    </div>
  );
}

function Head({ title, note, children }: { title: string; note: string; children?: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <h3 className="font-semibold">
        {title}
        <span className="ml-2 text-xs font-normal text-muted-foreground">{note}</span>
      </h3>
      {children}
    </div>
  );
}

interface ViewProps {
  data: KomutaGrowth;
  /** Bakılan kaynaklar (tek platform ya da hepsi). */
  sourceIds: string[];
  onPick: (key: string) => void;
}

const MAP_MAX = 24;
// Kutular bundan küçükse adı okunmaz → en az satanlar haritadan düşer.
const MIN_TILE = { w: 60, h: 40 };

/** Bütün kutuları okunur kalan en uzun liste (çok satandan aza). */
function fitBoxes(rows: ProductRow[], w: number, h: number): Box[] {
  for (let n = Math.min(MAP_MAX, rows.length); n > 0; n--) {
    const boxes = squarify(rows.slice(0, n).map((r) => r.t.now), w, h);
    if (n <= 5 || boxes.every((b) => b.w >= MIN_TILE.w && b.h >= MIN_TILE.h)) return boxes;
  }
  return [];
}

// Yazı boyu kutuya göre: büyük / orta / küçük / yalnız ad.
function MapTile({ r, box, onPick }: { r: ProductRow; box: Box; onPick: (key: string) => void }) {
  const { w, h } = box;
  const size = w > 190 && h > 120 ? "l" : w > 112 && h > 78 ? "m" : w > 64 && h > 44 ? "s" : "xs";
  return (
    <button
      type="button"
      onClick={() => onPick(r.p.key)}
      title={describe(r)}
      aria-label={describe(r)}
      style={{ left: box.x, top: box.y, width: Math.max(0, w - 4), height: Math.max(0, h - 4) }}
      className={cn(
        "@container absolute flex flex-col items-start overflow-hidden rounded-lg text-left transition-[filter] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-ring",
        size === "l" ? "justify-between p-4" : size === "m" ? "justify-between p-2.5" : "gap-0.5 p-1.5",
        heat(r),
      )}
    >
      <span
        className={cn(
          "w-full font-semibold wrap-break-word",
          size === "l" && "line-clamp-2 text-lg leading-snug 2xl:text-xl",
          size === "m" && "line-clamp-2 text-sm leading-tight",
          size === "s" && "truncate text-xs",
          size === "xs" && "truncate text-[10px]",
        )}
      >
        {r.p.name}
      </span>
      {size === "l" && (
        <span className="flex w-full flex-wrap items-baseline justify-between gap-x-3">
          <span className="text-xl font-bold tabular-nums 2xl:text-2xl">{changeWords(r)}</span>
          <span className="text-sm tabular-nums">haftada {fmtNum(r.t.now)}</span>
        </span>
      )}
      {size === "m" && (
        <span className="flex w-full items-baseline justify-between gap-1 tabular-nums">
          <span className="text-base font-bold whitespace-nowrap">{change(r)}</span>
          <span className="hidden text-xs whitespace-nowrap @min-[8.5rem]:inline">{fmtNum(r.t.now)} adet</span>
        </span>
      )}
      {size === "s" && <span className="text-xs font-bold tabular-nums whitespace-nowrap">{change(r)}</span>}
    </button>
  );
}

export function ProductMap({ data, sourceIds, picker, onPick }: ViewProps & { picker: React.ReactNode }) {
  const rows = useMemo(() => productRows(data, sourceIds).filter((r) => r.t.now > 0), [data, sourceIds]);
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const boxes = useMemo(() => fitBoxes(rows, w, h), [rows, w, h]);
  return (
    <Panel className="h-140 lg:h-full">
      <Head title="Ürün haritası" note="büyük kutu = çok satan · menü içindekiler hariç">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <HeatLegend />
          {picker}
        </div>
      </Head>
      <div ref={ref} className="relative min-h-0 flex-1">
        {rows.length === 0 && <Empty />}
        {boxes.map((b, i) => (
          <MapTile key={rows[i].p.key} r={rows[i]} box={b} onPick={onPick} />
        ))}
      </div>
    </Panel>
  );
}

export function ProductTable({
  data,
  colors,
  onPick,
}: Pick<ViewProps, "data" | "onPick"> & { colors: Record<string, string> }) {
  const [ref, { h }] = useSize<HTMLDivElement>();
  const all = useMemo(() => productRows(data, data.sources.map((s) => s.id)), [data]);
  const bySource = useMemo(
    () => data.sources.map((s) => new Map(productRows(data, [s.id]).map((r) => [r.p.key, r]))),
    [data],
  );
  const count = Math.max(5, Math.min(22, Math.floor((h - 36) / 40)));
  const cols = { gridTemplateColumns: `minmax(6rem, 1.3fr) repeat(${data.sources.length}, minmax(0, 1fr))` };
  return (
    <Panel className="h-140 lg:h-full">
      <Head title="Hangi ürün nerede artıyor?" note={`en çok satan ${Math.min(count, all.length)} ürün · haftalık adet, önce → şimdi · menü içindekiler hariç · — satılmadı`}>
        <HeatLegend />
      </Head>
      <div ref={ref} className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden text-xs sm:text-sm">
        <div className="grid h-8 shrink-0 items-center gap-1 text-xs font-medium" style={cols}>
          <span className="text-muted-foreground">Ürün</span>
          {data.sources.map((s) => (
            <span key={s.id} className="flex min-w-0 items-center justify-center gap-1.5" title={s.name}>
              <Dot color={colors[s.id]} />
              <span className="truncate">{s.name}</span>
            </span>
          ))}
        </div>
        {all.slice(0, count).map((row) => (
          <button
            key={row.p.key}
            type="button"
            onClick={() => onPick(row.p.key)}
            title={`${row.p.name} — detayını aç`}
            className="grid min-h-0 flex-1 gap-1 rounded-md text-left hover:brightness-95 focus-visible:outline-2 focus-visible:outline-ring"
            style={cols}
          >
            <span className="flex min-w-0 items-center font-medium">
              <span className="truncate">{row.p.name}</span>
            </span>
            {bySource.map((m, i) => {
              const r = m.get(row.p.key);
              return (
                <span
                  key={data.sources[i].id}
                  className={cn(
                    "flex min-w-0 items-center justify-center gap-x-2 overflow-hidden rounded-md px-1 tabular-nums",
                    r ? heat(r) : "text-muted-foreground/70",
                  )}
                >
                  {r ? (
                    <>
                      <span className="hidden whitespace-nowrap md:inline">
                        {fmtNum(r.t.before)} → {fmtNum(r.t.now)}
                      </span>
                      <span className="whitespace-nowrap font-bold">{change(r)}</span>
                    </>
                  ) : (
                    "—"
                  )}
                </span>
              );
            })}
          </button>
        ))}
      </div>
    </Panel>
  );
}

export function ProductMovers({ data, sourceIds, picker, onPick }: ViewProps & { picker: React.ReactNode }) {
  const [ref, { h }] = useSize<HTMLDivElement>();
  const rows = useMemo(() => productRows(data, sourceIds), [data, sourceIds]);
  const half = Math.max(3, Math.min(10, Math.floor(h / 34 / 2)));
  const up = movers(rows, "up");
  const down = movers(rows, "down");
  // Bir taraf azsa boşluğu diğerine bırak.
  const ups = up.slice(0, half + Math.max(0, half - down.length));
  const downs = down.slice(0, half + Math.max(0, half - up.length));
  const list = [...ups, ...downs.reverse()];
  const max = Math.max(1, ...list.map((r) => Math.abs(r.t.now - r.t.before)));
  const span = rows[0]?.t.span ?? 4;
  return (
    <Panel className="h-140 lg:h-full">
      <Head
        title="En çok artan ve azalan ürünler"
        note={`haftalık adet farkı · son ${span} hafta ile önceki ${span} hafta · en az %${PRODUCT_THRESHOLD} değişenler`}
      >
        {picker}
      </Head>
      <div className="mb-1 grid grid-cols-2 gap-4 text-xs font-semibold">
        <span className="text-right text-rose-700 dark:text-rose-400">◀ Azalıyor</span>
        <span className="text-emerald-700 dark:text-emerald-400">Artıyor ▶</span>
      </div>
      <div ref={ref} className="relative flex min-h-0 flex-1 flex-col">
        {list.length === 0 && <Empty />}
        {list.length > 0 && <span className="absolute inset-y-0 left-1/2 w-px bg-border" aria-hidden />}
        {list.map((r) => {
          const isUp = r.status === "up";
          const name = <span className="truncate text-sm font-medium">{r.p.name}</span>;
          const bar = (
            <>
              <span
                className={cn("h-3/5 max-h-7 shrink-0", isUp ? "rounded-r bg-emerald-500" : "rounded-l bg-rose-500")}
                style={{ width: `${(Math.abs(r.t.now - r.t.before) / max) * 60}%` }}
              />
              <span className="truncate text-xs tabular-nums text-muted-foreground">
                {fmtNum(r.t.before)} → <b className="text-foreground">{fmtNum(r.t.now)}</b>
                <span className="hidden sm:inline"> ({r.t.pct === null ? "yeni" : pctText(r.t.pct)})</span>
              </span>
            </>
          );
          return (
            <button
              key={r.p.key}
              type="button"
              onClick={() => onPick(r.p.key)}
              title={describe(r)}
              className="grid max-h-14 min-h-0 flex-1 grid-cols-2 items-stretch rounded hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span
                className={cn("flex min-w-0 items-center gap-2", isUp ? "justify-end pr-3" : "flex-row-reverse")}
              >
                {isUp ? name : bar}
              </span>
              <span className={cn("flex min-w-0 items-center gap-2 text-left", !isUp && "pl-3")}>{isUp ? bar : name}</span>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

function Empty() {
  return <p className="py-6 text-sm text-muted-foreground">Burada belirgin değişen ürün yok.</p>;
}
