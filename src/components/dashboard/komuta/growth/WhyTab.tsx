"use client";

import { type GrowthSource, type KomutaGrowth } from "@/actions/komutaGrowth";
import { shiftOf, type WeekValues } from "@/lib/dashboard/growth";
import { cn } from "@/lib/utils";
import { productWeeks } from "./movers";
import { Panel, fmtNum, fmtTL } from "./shared";

// "Neden?" — değişimin NEREDE olduğunu gösterir: sipariş mi sepet mi, hangi gün,
// hangi saat, yeni mi eski müşteri, hangi ürün. Hepsi aynı kıyas: son 2 hafta ↔
// önceki 4 hafta (haftalık ortalama). Sebep iddiası yok; cümleler yalnız sayıdan.

const FLAT = 10; // toplam bu oranın (%) altında değiştiyse "belirgin değişim yok"
const FEW_ORDERS = 25; // haftada bundan az siparişte gün/saat dökümü tesadüftür
const CONCENTRATED = 0.3; // kaybın en az bu payı tek dilimdeyse öne çıkarılır

const DAYS = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
// Gece yarısından sonrası (0–4) son dilime girer.
const BANDS: { label: string; has: (h: number) => boolean }[] = [
  { label: "14:00'e kadar", has: (h) => h >= 4 && h < 14 },
  { label: "14:00 – 16:00", has: (h) => h >= 14 && h < 16 },
  { label: "16:00 – 18:00", has: (h) => h >= 16 && h < 18 },
  { label: "18:00 – 20:00", has: (h) => h >= 18 && h < 20 },
  { label: "20:00 sonrası", has: (h) => h >= 20 || h < 4 },
];

interface Diff {
  key: string;
  label: string;
  before: number;
  now: number;
}

/** Açılışta en çok düşen (yeterli siparişi olan) kaynak. */
export function defaultWhySource(data: KomutaGrowth): string {
  const ranked = data.sources
    .map((s) => ({ s, x: shiftOf(s.orders) }))
    .filter((r) => r.x && r.x.pct !== null && r.x.before >= FEW_ORDERS)
    .sort((a, b) => a.x!.pct! - b.x!.pct!);
  return (ranked[0]?.s ?? data.sources[0])?.id ?? "";
}

/** Kaynağın kaydı olmayan haftaları null bırakarak dilim toplamları. */
function slotDiff(s: GrowthSource, key: string, label: string, has: (dow: number, hour: number) => boolean): Diff | null {
  const orders = s.orders.slice(-s.slots.length);
  const x = shiftOf(
    s.slots.map((week, w) =>
      orders[w] === null ? null : week.reduce((sum, n, i) => (has(Math.floor(i / 24), i % 24) ? sum + n : sum), 0),
    ),
  );
  return x && { key, label, before: x.before, now: x.now };
}

const delta = (d: Diff) => d.now - d.before;

/** Toplam değişimle aynı yöndeki en büyük dilim ve o yöndeki payı. */
function biggest(rows: Diff[], down: boolean) {
  const same = rows.filter((r) => (down ? delta(r) < 0 : delta(r) > 0));
  const sum = same.reduce((s, r) => s + Math.abs(delta(r)), 0);
  const top = same.sort((a, b) => Math.abs(delta(b)) - Math.abs(delta(a)))[0];
  return top && sum > 0 ? { top, share: Math.abs(delta(top)) / sum } : null;
}

/** Dilimin kendi değişimi; FLAT altı renksiz kalır. */
function tone(d: Diff): "up" | "down" | "flat" {
  const pct = d.before > 0 ? (delta(d) / d.before) * 100 : d.now > 0 ? Infinity : 0;
  return pct <= -FLAT ? "down" : pct >= FLAT ? "up" : "flat";
}

// Her satırda iki çubuk: gri = önce, renkli = şimdi. (Yalnız farkı çizmek, her şey
// düştüğünde ekranda sadece kırmızı çizgi bırakıyordu.)
function DiffRows({ rows, mark, onPick }: { rows: Diff[]; mark?: string; onPick?: (key: string) => void }) {
  const max = Math.max(0.5, ...rows.flatMap((r) => [r.before, r.now]));
  return (
    <ul className="flex min-h-0 flex-1 flex-col justify-evenly gap-0.5">
      {rows.map((r) => {
        const t = tone(r);
        const body = (
          <>
            <span className="flex w-full items-baseline justify-between gap-2 leading-tight">
              <span className={cn("min-w-0 truncate text-sm leading-tight", r.key === mark && "font-bold")}>{r.label}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {fmtNum(r.before)} → <b className="text-sm leading-tight text-foreground">{fmtNum(r.now)}</b>
              </span>
            </span>
            <span className="mt-0.5 block space-y-px" aria-hidden>
              <span
                className="block h-1.5 rounded-r-full bg-slate-300 2xl:h-2.5 dark:bg-slate-600"
                style={{ width: `${(r.before / max) * 100}%` }}
              />
              <span
                className={cn(
                  "block h-1.5 rounded-r-full 2xl:h-2.5",
                  t === "down" ? "bg-rose-500" : t === "up" ? "bg-emerald-500" : "bg-slate-500",
                )}
                style={{ width: `${(r.now / max) * 100}%` }}
              />
            </span>
          </>
        );
        return (
          <li key={r.key}>
            {onPick ? (
              <button
                type="button"
                onClick={() => onPick(r.key)}
                title={`${r.label} — detayını aç`}
                className="block w-full rounded px-1 text-left hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
              >
                {body}
              </button>
            ) : (
              <div className="px-1">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Big({ label, before, now, pct, fmt }: { label: string; before: number; now: number; pct: number | null; fmt: (n: number) => string }) {
  const p = pct === null ? 0 : Math.round(pct);
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm text-muted-foreground">{fmt(before)} →</span>
        <span className="text-2xl font-bold tracking-tight">{fmt(now)}</span>
        <span
          className={cn(
            "text-sm font-semibold",
            p <= -FLAT ? "text-rose-700 dark:text-rose-400" : p >= FLAT ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground",
          )}
        >
          {Math.abs(p) < 3 ? "aynı" : `${p < 0 ? "▼" : "▲"} %${Math.abs(p)}`}
        </span>
      </p>
    </div>
  );
}

function Key({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("h-2 w-4 rounded-r-full", className)} aria-hidden />
      {children}
    </span>
  );
}

function Card({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <Panel>
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-2 truncate text-xs text-muted-foreground" title={note}>
        {note ?? "haftalık sipariş, önce → şimdi"}
      </p>
      {children}
    </Panel>
  );
}

export function WhyTab({
  data,
  sourceId,
  onProduct,
}: {
  data: KomutaGrowth;
  sourceId: string;
  onProduct: (key: string) => void;
}) {
  const s = data.sources.find((x) => x.id === sourceId);
  const o = s && shiftOf(s.orders);
  if (!s || !o) {
    return <p className="p-4 text-sm text-muted-foreground">Bu kaynak için en az 4 haftalık kayıt gerekiyor.</p>;
  }
  const rev = shiftOf(s.revenue);
  const basket = rev && o.now > 0 && o.before > 0 ? { before: rev.before / o.before, now: rev.now / o.now } : null;
  const basketPct = basket ? ((basket.now - basket.before) / basket.before) * 100 : null;

  const isDiff = (d: Diff | null): d is Diff => d !== null;
  const days = DAY_ORDER.map((d) => slotDiff(s, String(d), DAYS[d], (dow) => dow === d)).filter(isDiff);
  const bands = BANDS.map((b) => slotDiff(s, b.label, b.label, (_, h) => b.has(h))).filter(isDiff);
  const offset = s.orders.length - s.slots.length;
  const custom = (key: string, label: string, v: number[]): Diff | null => {
    const x = shiftOf(v.map((n, w) => (s.orders[offset + w] === null ? null : n)) as WeekValues);
    return x && { key, label, before: x.before, now: x.now };
  };
  const people = s.customers
    ? [
        custom("repeat", "Eski müşteri", s.customers.repeat),
        custom("first", "İlk kez sipariş veren", s.customers.first),
      ].filter(isDiff)
    : [];
  const down = o.now < o.before;
  const pct = Math.round(o.pct ?? 0);
  const flat = Math.abs(pct) < FLAT;
  const products = data.products
    .flatMap((p) => {
      const x = shiftOf(productWeeks(data, p, s.id));
      return x ? [{ key: p.key, label: p.name, before: x.before, now: x.now }] : [];
    })
    .filter((r) => (flat ? delta(r) !== 0 : down ? delta(r) < 0 : delta(r) > 0))
    .sort((a, b) => Math.abs(delta(b)) - Math.abs(delta(a)))
    .slice(0, 7);

  const few = o.before < FEW_ORDERS;
  const day = biggest(days, down);
  const band = biggest(bands, down);
  const person = biggest(people, down);
  const word = down ? "Kayıp" : "Artış";
  const span = (d: Diff) => `${fmtNum(d.before)} → ${fmtNum(d.now)}`;

  const facts: string[] = [];
  if (!flat && !few) {
    if (day) {
      facts.push(
        day.share >= CONCENTRATED
          ? `${word} en çok ${day.top.label} günü (${span(day.top)}).`
          : `${word} tek bir güne değil, haftaya yayılmış.`,
      );
    }
    if (band && band.share >= CONCENTRATED) facts.push(`Saat olarak en çok ${band.top.label} arası değişmiş (${span(band.top)}).`.replace("kadar arası", "kadar").replace("sonrası arası", "sonrası"));
    if (person && person.share >= 0.6) {
      facts.push(
        person.top.key === "first"
          ? `Asıl fark yeni müşteride (${span(person.top)}).`
          : `Asıl fark eski müşterilerin siparişinde (${span(person.top)}).`,
      );
    }
    if (basketPct !== null) {
      facts.push(
        Math.abs(basketPct) < 5
          ? "Sepet tutarı değişmemiş; sorun sepette değil, sipariş sayısında.".replace("sorun", down ? "sorun" : "fark")
          : `Sepet tutarı da %${Math.abs(basketPct).toFixed(0)} ${basketPct < 0 ? "küçülmüş" : "büyümüş"}.`,
      );
    }
  }

  return (
    <div className="flex flex-col gap-3 lg:h-full">
      <section
        className={cn(
          "shrink-0 rounded-xl border px-4 py-3",
          flat || few
            ? "bg-card"
            : down
              ? "border-rose-200 bg-rose-50 text-rose-950 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-100"
              : "border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100",
        )}
      >
        <h2 className="text-lg font-bold tracking-tight">
          {s.name}:{" "}
          {flat
            ? "son 2 haftada belirgin bir değişim yok"
            : `son 2 haftada sipariş %${Math.abs(pct)} ${down ? "azaldı" : "arttı"}`}{" "}
          <span className="font-normal">
            (haftada {fmtNum(o.before)} → {fmtNum(o.now)})
          </span>
        </h2>
        <p className="mt-0.5 text-sm">
          {few ? "Sipariş sayısı az; aşağıdaki gün ve saat farkları tesadüf olabilir." : facts.join(" ")}
        </p>
      </section>

      <div className="grid min-h-0 flex-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card title="Sipariş mi, sepet mi?" note={`son 2 hafta, önceki ${o.weeks} haftaya göre`}>
          <div className="flex min-h-0 flex-1 flex-col justify-evenly gap-3">
            <Big label="Haftalık sipariş" before={o.before} now={o.now} pct={o.pct} fmt={fmtNum} />
            {basket && <Big label="Ortalama sepet" before={basket.before} now={basket.now} pct={basketPct} fmt={fmtTL} />}
            {people.length > 0 && (
              <div className="border-t pt-2">
                <DiffRows rows={people} mark={person && person.share >= 0.6 ? person.top.key : undefined} />
              </div>
            )}
          </div>
        </Card>
        <Card title="Hangi gün?">
          <DiffRows rows={days} mark={day?.top.key} />
        </Card>
        <Card title="Hangi saat?">
          <DiffRows rows={bands} mark={band?.top.key} />
        </Card>
        <Card title={flat ? "En çok değişen ürünler" : down ? "En çok azalan ürünler" : "En çok artan ürünler"} note="haftalık adet, önce → şimdi">
          {products.length > 0 ? (
            <DiffRows rows={products} onPick={onProduct} />
          ) : (
            <p className="text-sm text-muted-foreground">Belirgin değişen ürün yok.</p>
          )}
        </Card>
      </div>
      <p className="shrink-0 text-xs text-muted-foreground">
        <span className="mr-4 inline-flex flex-wrap items-center gap-x-3 text-foreground">
          <Key className="bg-slate-300 dark:bg-slate-600">önce</Key>
          <Key className="bg-rose-500">şimdi, azaldı</Key>
          <Key className="bg-emerald-500">şimdi, arttı</Key>
          <Key className="bg-slate-500">şimdi, pek değişmedi</Key>
        </span>
        Bu sekme değişimin nerede olduğunu gösterir; kampanya, yorum ya da kapalı kalınan saat gibi sebepleri bilemez.
      </p>
    </div>
  );
}
