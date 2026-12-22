"use client";

import { useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";

import { type KomutaGrowth } from "@/actions/komutaGrowth";
import { growthTrend, piecesInPack, sumWeeks, type WeekValues } from "@/lib/dashboard/growth";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { Segmented } from "../KomutaUI";
import { BeforeAfterBars, MiniColumns, StackedColumns } from "./charts";
import { MIN_QTY, PRODUCT_THRESHOLD, movers, productRows, productWeeks } from "./movers";
import { Dot, Panel, fmtNum, pctText, type ColumnAxis } from "./shared";

type Filter = "all" | "up" | "down";

// Solda kendi içinde kayan ürün listesi, sağda seçilen ürünün grafikleri.
export function ProductDetail({
  data,
  colors,
  view,
  axis,
  rangePicker,
  picked,
  onPick,
}: {
  data: KomutaGrowth;
  colors: Record<string, string>;
  view: (v: WeekValues) => WeekValues;
  axis: ColumnAxis;
  rangePicker: React.ReactNode;
  picked: string | null;
  onPick: (key: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [scope, setScope] = useState("all");
  const [withPacks, setWithPacks] = useState(true);
  const detailRef = useRef<HTMLDivElement>(null);

  const rows = useMemo(
    () => productRows(data, scope === "all" ? data.sources.map((s) => s.id) : [scope]),
    [data, scope],
  );
  const up = useMemo(() => movers(rows, "up"), [rows]);
  const down = useMemo(() => movers(rows, "down"), [rows]);
  const q = query.trim().toLocaleLowerCase("tr-TR");
  const list = (filter === "up" ? up : filter === "down" ? down : rows).filter(
    (r) => !q || r.p.name.toLocaleLowerCase("tr-TR").includes(q),
  );

  const selected = data.products.find((p) => p.key === picked) ?? data.products[0];
  const packs = useMemo(
    () =>
      selected
        ? data.products
            .filter((p) => p.key !== selected.key)
            .map((p) => ({ p, pieces: piecesInPack(selected.name, p.name) }))
            .filter((x) => x.pieces > 0)
        : [],
    [data, selected],
  );
  if (!selected) return <p className="text-sm text-muted-foreground">Henüz ürün satışı yok.</p>;

  const perSource = data.sources.map((s) => ({
    ...s,
    values: sumWeeks([
      productWeeks(data, selected, s.id),
      ...(withPacks ? packs.map((x) => productWeeks(data, x.p, s.id, x.pieces)) : []),
    ]),
  }));
  const series = perSource.map((s) => ({
    id: s.id,
    label: s.name,
    color: colors[s.id],
    values: view(s.values),
  }));

  const pick = (key: string) => {
    onPick(key);
    // Dar ekranda grafik listenin altında kalır → oraya kaydır.
    if (window.innerWidth < 1024) detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="grid gap-3 lg:h-full lg:grid-cols-[20rem_1fr] 2xl:grid-cols-[26rem_1fr]">
      <Panel className="max-h-128 gap-2 lg:max-h-none">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ürün ara…"
              aria-label="Ürün ara"
              className="h-9 pl-8"
            />
          </div>
          <Select value={scope} onValueChange={setScope}>
            <SelectTrigger className="h-9 w-32 shrink-0" aria-label="Platform">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Her yer</SelectItem>
              {data.sources.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Segmented
          ariaLabel="Ürün durumu"
          value={filter}
          onChange={setFilter}
          options={[
            { id: "all", label: "Tümü" },
            { id: "up", label: `▲ Artan ${up.length}` },
            { id: "down", label: `▼ Azalan ${down.length}` },
          ]}
          className="self-start"
        />
        <p className="text-[11px] text-muted-foreground">Haftalık ortalama adet: önce → şimdi</p>
        <ul className="-mx-2 min-h-0 flex-1 overflow-y-auto">
          {list.map((r) => {
            const active = r.p.key === selected.key;
            return (
              <li key={r.p.key}>
                <button
                  type="button"
                  onClick={() => pick(r.p.key)}
                  aria-current={active || undefined}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-muted/60",
                    active && "bg-muted",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium" title={r.p.name}>
                      {r.p.name}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {fmtNum(r.t.before)} → <b className="text-foreground">{fmtNum(r.t.now)}</b>
                    </span>
                  </span>
                  <MiniColumns values={r.values.slice(-12)} tone={r.status} />
                  <span
                    className={cn(
                      "w-14 shrink-0 text-right text-sm font-semibold tabular-nums",
                      r.status === "up" && "text-emerald-700 dark:text-emerald-400",
                      r.status === "down" && "text-rose-700 dark:text-rose-400",
                      r.status === "flat" && "text-muted-foreground",
                    )}
                  >
                    {r.t.pct === null ? "Yeni" : pctText(r.t.pct)}
                  </span>
                </button>
              </li>
            );
          })}
          {list.length === 0 && <li className="px-2 py-4 text-sm text-muted-foreground">Ürün bulunamadı.</li>}
        </ul>
      </Panel>

      <div ref={detailRef} className="flex min-h-0 min-w-0 scroll-mt-4 flex-col gap-3">
        <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1 px-1">
          <h3 className="mr-auto min-w-0 truncate text-lg font-bold tracking-tight">{selected.name}</h3>
          {packs.length > 0 && (
            <label
              className="flex cursor-pointer items-center gap-2 text-xs"
              title={packs.map((x) => `${x.p.name}: ${x.pieces} adet`).join("\n")}
            >
              <Checkbox checked={withPacks} onCheckedChange={(v) => setWithPacks(v === true)} />
              {packs.length} menü/paketin içindekini de say
            </label>
          )}
          {rangePicker}
        </div>
        <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[1fr_18rem] 2xl:grid-cols-[1fr_26rem]">
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold">
                Kaç adet satıldı?
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {axis.size === 1 ? "her sütun bir hafta" : "her sütun 4 hafta"}
                </span>
              </h4>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {series.map((s) => (
                  <span key={s.id} className="flex items-center gap-1.5">
                    <Dot color={s.color} />
                    {s.label}
                  </span>
                ))}
              </div>
            </div>
            <StackedColumns series={series} axis={axis} className="mt-2" />
          </Panel>
          <Panel className="lg:overflow-y-auto">
            <h4 className="mb-4 font-semibold">
              Nerede artıyor, nerede azalıyor?
              <span className="block text-xs font-normal text-muted-foreground">
                haftalık ortalama adet · son 4 hafta ile önceki 4 hafta
              </span>
            </h4>
            <BeforeAfterBars
              rows={perSource.map((s) => ({
                id: s.id,
                label: s.name,
                color: colors[s.id],
                trend: growthTrend(s.values),
              }))}
              threshold={PRODUCT_THRESHOLD}
              fewBelow={MIN_QTY}
            />
          </Panel>
        </div>
      </div>
    </div>
  );
}
