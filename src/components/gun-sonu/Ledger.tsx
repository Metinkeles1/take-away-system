"use client";

import { useMemo, useState } from "react";
import { Ban, Bike, Building2, ChevronDown, Clock, Hand, Landmark, ListFilter, Receipt } from "lucide-react";

import type { EndOfDayComparison, EndOfDayOrder, EndOfDayReport } from "@/actions/endOfDay";
import type { TrendyolCategoryEarning } from "@/actions/trendyolDashboard";
import { Skeleton } from "@/components/ui/skeleton";
import { MEAL_CARD_PROVIDER_CUT } from "@/lib/commission";
import { cn, formatCurrency } from "@/lib/utils";
import { accountColor } from "@/lib/integrations/trendyol/accountColors";

import {
  EPSILON,
  METHOD_META,
  METHOD_ORDER,
  isLate,
  orderTakeHome,
  ownNet,
  orderParts,
  scopeFromKey,
  trendyolNet,
  yemeksepetiMethods,
  yemeksepetiNet,
  type LedgerScope,
  type OrderFilter,
} from "./meta";

interface SubLine {
  label: string;
  count: number;
  amount: number;
  scope?: LedgerScope; // varsa tıklanınca listeyi süzer
}

// Satır açılınca gösterilen hesap: ödenen → kesintiler → net.
interface Step {
  label: string;
  amount: number; // negatif = kesinti
  total?: boolean; // sonuç satırı (kalın, üstü çizgili)
}

interface Row {
  key: string;
  label: string;
  count: number | null;
  amount: number;
  color: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  scope?: LedgerScope;
  steps?: Step[];
  subs: SubLine[];
  subNote?: string;
}

interface Props {
  report: EndOfDayReport | null;
  orders: EndOfDayOrder[];
  comparison: EndOfDayComparison | null;
  targetMin: number;
  courierPending: number | null; // kuryelerde teslim edilmemiş para (yalnız bugün)
  isLoading: boolean;
  filter: OrderFilter;
  onFilter: (f: OrderFilter) => void;
}

// Para Defteri — günün parası nereden geldi, eline net ne geçti. Rakamlar
// rapordan (Trendyol API + yerel DB) gelir; gün kapatılınca dondurulan budur.
// Satıra tıkla → alt kırılım açılır ve sağdaki sipariş listesi o satıra süzülür.
export function Ledger({ report, orders, comparison, targetMin, courierPending, isLoading, filter, onFilter }: Props) {
  const rows = useMemo(() => (report ? buildRows(report, orders) : []), [report, orders]);
  const net = rows.reduce((s, r) => s + r.amount, 0);
  const corp = report ? buildCorporateRow(report) : null;
  const selected = filter.scope?.key;
  // Listesi olmayan satırlar (kurumsal) yalnız açılır/kapanır, listeyi süzmez.
  const [expanded, setExpanded] = useState<string | null>(null);
  // Detaylar açık mı — tercih tarayıcıda hatırlanır. Sunucu çiziminde iskelet
  // gösterildiği için ilk değerin sunucu/tarayıcı farkı ekrana yansımaz.
  const [showDetails, setShowDetails] = useState(() => {
    try {
      return typeof window !== "undefined" && localStorage.getItem(DETAILS_KEY) === "1";
    } catch {
      return false;
    }
  });

  const select = (scope: LedgerScope | undefined) =>
    onFilter({ ...filter, scope: scope && selected !== scope.key ? scope : undefined, state: undefined });
  const selectKey = (key: string, name?: string) => select(scopeFromKey(key, name));

  if (isLoading || !report) {
    return (
      <div className="flex flex-col gap-3 p-5">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-3 w-full" />
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    );
  }

  const delivered = orders.filter((o) => o.status === "delivered" && o.durationMin != null);
  const avgDur = delivered.length ? delivered.reduce((s, o) => s + (o.durationMin ?? 0), 0) / delivered.length : null;
  const late = orders.filter((o) => isLate(o, targetMin)).length;
  // İptal edilen siparişlerin tutarı — toplama girmeyen, bilgi amaçlı.
  const cancelledAmount = orders.reduce((s, o) => (o.status === "cancelled" ? s + o.total : s), 0);
  const cuts = dayCuts(report);
  const change =
    comparison && comparison.totalRevenue > 0
      ? Math.round(((report.totalRevenue - comparison.totalRevenue) / comparison.totalRevenue) * 100)
      : null;

  const renderRow = (r: Row) => {
    const open =
      expanded === r.key ||
      (selected != null && (selected === r.key || r.subs.some((s) => s.scope?.key === selected)));
    const Icon = r.icon;
    return (
      <div key={r.key} className={cn("rounded-lg", open && "bg-muted/50")}>
        <button
          type="button"
          onClick={() => (r.scope ? select(r.scope) : setExpanded((e) => (e === r.key ? null : r.key)))}
          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted/60 sm:min-h-0 sm:gap-2.5 sm:px-3"
        >
          <span className="size-2.5 shrink-0 rounded-sm" style={{ background: r.color }} />
          <Icon className="hidden size-3.5 shrink-0 text-muted-foreground sm:block" />
          <span className="min-w-0 flex-1 truncate font-medium">{r.label}</span>
          {r.count != null && (
            <span className="hidden text-[11px] tabular-nums text-muted-foreground sm:inline">{r.count}</span>
          )}
          <span className="text-right font-semibold whitespace-nowrap tabular-nums sm:w-24">{formatCurrency(r.amount)}</span>
          <ChevronDown
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground/60 transition-transform",
              open && "rotate-180",
              r.subs.length === 0 && !r.subNote && !r.steps && "invisible",
            )}
          />
        </button>
        {open && (r.subs.length > 0 || r.subNote || r.steps) && (
          <div className="flex flex-col pr-2 pb-1.5 pl-6 sm:pr-8 sm:pl-10">
            {r.steps && <Steps steps={r.steps} className="px-2 pb-1.5" />}
            {r.subs.map((s) => (
              <button
                key={s.label}
                type="button"
                disabled={!s.scope}
                onClick={() => s.scope && select(s.scope)}
                className={cn(
                  "flex min-h-9 items-center gap-2 rounded px-2 py-1 text-left text-xs sm:min-h-0",
                  s.scope && "hover:bg-background/70",
                  selected != null && s.scope?.key === selected && "bg-background font-medium ring-1 ring-border",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{s.label}</span>
                <span className="tabular-nums text-muted-foreground">{s.count}</span>
                <span className="w-20 text-right tabular-nums">{formatCurrency(s.amount)}</span>
              </button>
            ))}
            {r.subNote && <p className="px-2 pt-1 text-[11px] text-muted-foreground">{r.subNote}</p>}
          </div>
        )}
      </div>
    );
  };

  const ownRows = rows.filter((r) => r.key.startsWith("own-"));
  const ownTotal = ownRows.reduce((s, r) => s + r.amount, 0);
  const hasPlatforms = rows.some((r) => r.key.startsWith("ty-") || r.key.startsWith("ys-")) || hasPlatformData(report);
  // Platform yoksa açılışta gösterilecek bir şey kalmaz → detay kendiliğinden açık.
  const detailsOpen = showDetails || !hasPlatforms;
  const toggleDetails = () => {
    const next = !showDetails;
    setShowDetails(next);
    try {
      localStorage.setItem(DETAILS_KEY, next ? "1" : "0");
    } catch {
      // gizli sekme vb. — tercih kaydedilmez, sorun değil
    }
  };
  const stateFilter = (s: "open" | "late" | "cancelled") =>
    onFilter({ ...filter, scope: undefined, state: filter.state === s ? undefined : s });

  return (
    <div className="flex flex-col gap-3 p-3 sm:p-3.5">
      {/* Kapanmadan önce bakılacaklar — yalnız varsa, tek satır */}
      {(report.openAmount > EPSILON || (courierPending != null && courierPending > EPSILON)) && (
        <div className="flex flex-col gap-0.5 rounded-xl border border-amber-300/70 bg-amber-50/70 px-1.5 py-1 dark:border-amber-800/60 dark:bg-amber-950/25">
          <Notice
            icon={Bike}
            tone="warn"
            label="Kuryelerde teslim edilmemiş"
            value={courierPending && courierPending > EPSILON ? formatCurrency(courierPending) : null}
          />
          <Notice
            icon={Receipt}
            tone="warn"
            label="Açık hesap · tahsil edilmedi"
            value={report.openAmount > EPSILON ? `${report.openCount} · ${formatCurrency(report.openAmount)}` : null}
            active={filter.state === "open"}
            onClick={() => stateFilter("open")}
          />
        </div>
      )}

      {/* Eline geçen net — açılışta hep görünür */}
      {(rows.length > 0 || hasPlatforms) && (
        <div className="flex flex-col gap-0.5 rounded-2xl border px-3.5 py-3">
          <span className="text-xs font-medium text-muted-foreground">Eline geçen net</span>
          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="text-3xl font-bold tracking-tight tabular-nums">{formatCurrency(net)}</span>
            {change != null && (
              <span
                className={cn(
                  "text-xs font-medium tabular-nums",
                  change > 0 ? "text-emerald-600 dark:text-emerald-400" : change < 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground",
                )}
                title={`Geçen hafta aynı gün ciro: ${formatCurrency(comparison!.totalRevenue)}`}
              >
                {change > 0 ? "▲" : change < 0 ? "▼" : ""} %{Math.abs(change)} geçen haftaya göre
              </span>
            )}
          </span>
          <span className="text-xs tabular-nums text-muted-foreground">
            {report.packageCount} paket · ort. sepet {formatCurrency(report.avgBasket)}
            {avgDur != null && ` · ort. teslim ${Math.round(avgDur)} dk`}
          </span>
        </div>
      )}

      <PlatformSummary report={report} orders={orders} selected={selected} onSelect={selectKey} />

      {!hasPlatforms && rows.length === 0 && !corp && (
        <p className="py-10 text-center text-sm text-muted-foreground">Bu gün tahsilat yok</p>
      )}

      {hasPlatforms && (
        <button
          type="button"
          onClick={toggleDetails}
          aria-expanded={detailsOpen}
          className="flex min-h-11 items-center justify-center gap-2 rounded-xl border bg-muted/40 text-sm font-semibold transition-colors hover:bg-muted"
        >
          {detailsOpen ? "Detayları gizle" : "Detayları göster"}
          <ChevronDown className={cn("size-4 transition-transform", detailsOpen && "rotate-180")} />
        </button>
      )}

      {detailsOpen && (
        <>
          <TrendyolDetailCard report={report} orders={orders} selected={selected} onSelect={selectKey} />
          <YemeksepetiDetailCard report={report} selected={selected} onSelect={selectKey} />

          {/* Kendi siparişler — yöntem satırları (tıkla → liste süzülür) */}
          {(ownRows.length > 0 || corp) && (
            <div className="flex flex-col rounded-2xl border p-1.5">
              {ownRows.length > 0 && (
                <>
                  <div className="flex items-center gap-2.5 px-2 pt-1.5 pb-1">
                    <BrandBadge letter="K" className="bg-green-600 text-white" />
                    <span className="flex-1 text-[15px] font-bold">Kendi siparişler</span>
                    <span className="text-[15px] font-extrabold tabular-nums">{formatCurrency(ownTotal)}</span>
                  </div>
                  {ownRows.map(renderRow)}
                </>
              )}
              {corp && (
                <div className={cn("flex flex-col", ownRows.length > 0 && "mt-1 border-t pt-1.5")}>
                  <span className="px-3 pb-1 text-[11px] font-medium text-muted-foreground">
                    Açık hesaba yazılan · nete dahil değil
                  </span>
                  {renderRow(corp)}
                </div>
              )}
            </div>
          )}

          {/* Günün özeti */}
          <div className="flex flex-col gap-2 rounded-2xl bg-muted/50 px-3.5 py-3">
            <span className="text-[11px] font-bold tracking-wide text-muted-foreground uppercase">Günün özeti</span>
            <div className="flex flex-col gap-0.5 sm:grid sm:grid-cols-3 sm:gap-2">
              <Stat label="Ciro" hint="Müşterilerin ödediği" value={cuts.revenue} />
              <Stat label="Platform kesintisi" hint="Trendyol + Yemeksepeti komisyon ve ücretleri" value={-cuts.commission} />
              <Stat label="Yemek k. kesintisi" hint="Sağlayıcı %10" value={-cuts.mealCut} />
            </div>
            <div className="-mx-1.5 flex flex-col">
              <Notice
                icon={Clock}
                tone="bad"
                label={`Geç teslim · ${targetMin} dk üstü`}
                value={late > 0 ? String(late) : null}
                active={filter.state === "late"}
                onClick={() => stateFilter("late")}
              />
              <Notice
                icon={Ban}
                tone="bad"
                label="İptal · toplama dahil değil"
                value={
                  report.cancelledCount > 0
                    ? cancelledAmount > EPSILON
                      ? `${report.cancelledCount} · ${formatCurrency(cancelledAmount)}`
                      : String(report.cancelledCount)
                    : null
                }
                active={filter.state === "cancelled"}
                onClick={() => stateFilter("cancelled")}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// Trendyol ödeme türünün hesabı: müşterinin ödediği → komisyon → yemek kartı
// sağlayıcı kesintisi → sana geçen net. customerPaid yoksa (eski snapshot)
// indirimsiz tutara düşülür; o durumda "komisyon" kampanya indirimini de içerir.
interface CatBreak {
  count: number;
  paid: number;
  discount: number; // restoranın kampanya indirimi (ödenen tutara zaten yansımış)
  commission: number;
  providerCut: number;
  net: number;
}

function catBreak(c: TrendyolCategoryEarning | undefined): CatBreak {
  if (!c) return { count: 0, paid: 0, discount: 0, commission: 0, providerCut: 0, net: 0 };
  const paid = c.customerPaid ?? c.gross;
  return {
    count: c.count,
    paid,
    discount: Math.max(c.gross - paid, 0),
    commission: Math.max(paid - c.trendyolNet, 0),
    providerCut: Math.max(c.trendyolNet - c.bankNet, 0),
    net: c.bankNet,
  };
}

function addBreak(a: CatBreak, b: CatBreak): CatBreak {
  return {
    count: a.count + b.count,
    paid: a.paid + b.paid,
    discount: a.discount + b.discount,
    commission: a.commission + b.commission,
    providerCut: a.providerCut + b.providerCut,
    net: a.net + b.net,
  };
}

function tyBreaks(report: EndOfDayReport) {
  const e = report.trendyol?.available ? report.trendyol.earnings : null;
  return {
    card: catBreak(e?.creditCard),
    ticket: catBreak(e?.ticket),
    door: catBreak(e?.onDelivery),
    hasEarnings: !!e,
  };
}

// Günün kesinti özeti (başlıktaki üç rakam).
function dayCuts(report: EndOfDayReport) {
  const t = tyBreaks(report);
  const all = addBreak(addBreak(t.card, t.ticket), t.door);
  return {
    revenue: report.totalRevenue,
    commission: all.commission + (report.yemeksepeti?.fees ?? 0),
    mealCut: all.providerCut + ownNet(report).mealCut,
  };
}

function Stat({ label, hint, value }: { label: string; hint: string; value: number }) {
  return (
    <div
      className="flex min-w-0 items-baseline justify-between gap-2 sm:flex-col sm:items-stretch sm:gap-0 sm:rounded-lg sm:bg-muted/50 sm:px-2 sm:py-1.5"
      title={hint}
    >
      <span className="truncate text-xs text-muted-foreground">{label}</span>
      <span
        className={cn(
          "text-sm font-semibold whitespace-nowrap tabular-nums sm:truncate",
          value < 0 && "text-rose-600 dark:text-rose-400",
        )}
      >
        {value < 0 ? `−${formatCurrency(-value)}` : formatCurrency(value)}
      </span>
    </div>
  );
}

function Steps({ steps, className }: { steps: Step[]; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-0.5 text-xs", className)}>
      {steps.map((st) => (
        <div
          key={st.label}
          className={cn(
            "flex justify-between gap-3",
            st.total ? "mt-0.5 border-t pt-1 font-semibold" : "text-muted-foreground",
          )}
        >
          <span className="min-w-0">{st.label}</span>
          <span className="whitespace-nowrap tabular-nums">
            {st.amount < 0 ? `−${formatCurrency(-st.amount)}` : formatCurrency(st.amount)}
          </span>
        </div>
      ))}
    </div>
  );
}

// Açılış ekranı — her gün bakılan dört rakam + nakit fiş:
//   Trendyol: bankaya yatacak / kapıda aldım · Yemeksepeti: aynı ikisi.
//   bankaya = platformun ödemesi: online − TÜM kesintiler (kapıda siparişlerin
//             komisyonu da buradan düşer)
//   kapıda  = kapıda alınan paranın tamamı (gün sonu fişiyle karşılaştırılan)
// Rakamlar platform API'sinden (gün kapatılınca dondurulan rapor). İşletme
// kırılımı siparişlerden oranlanır → satırların toplamı karttaki rakamla aynı.
// Hücreye tıkla → sağdaki liste süzülür. Ayrıntı "Detayları göster"de.
const DETAILS_KEY = "gunSonu.details";

function hasPlatformData(report: EndOfDayReport): boolean {
  const ty = trendyolNet(report.trendyol);
  return (ty.available && ((report.trendyol?.orderCount ?? 0) > 0 || ty.total > EPSILON)) || yemeksepetiNet(report.yemeksepeti).available;
}

interface TyAccountAgg {
  id: string;
  name: string;
  color: string;
  bankEst: number; // siparişlerden tahmini bankaya yatacak (oran için)
  onlineCount: number;
  doorCount: number;
  kasa: number;
  receipt: number;
  receiptCount: number;
}

function tyAccountAggs(orders: EndOfDayOrder[]): TyAccountAgg[] {
  const map = new Map<string, TyAccountAgg>();
  for (const o of orders) {
    if (o.channel !== "trendyol" || !o.account || o.status === "cancelled") continue;
    const a = map.get(o.account.id) ?? {
      id: o.account.id,
      name: o.account.name,
      color: o.account.color,
      bankEst: 0,
      onlineCount: 0,
      doorCount: 0,
      kasa: 0,
      receipt: 0,
      receiptCount: 0,
    };
    if (o.onDoor) {
      a.doorCount++;
      a.kasa += o.method === "meal_card" ? o.total * (1 - MEAL_CARD_PROVIDER_CUT) : o.total;
      // Kapıda siparişin komisyonu Trendyol'un yatıracağından düşer.
      if (o.net != null) a.bankEst -= Math.max(o.total - o.net, 0);
    } else {
      a.onlineCount++;
      a.bankEst += orderTakeHome(o) ?? 0;
      if (o.method === "online") {
        a.receipt += o.total;
        a.receiptCount++;
      }
    }
    map.set(o.account.id, a);
  }
  return [...map.values()].sort((x, y) => y.onlineCount + y.doorCount - (x.onlineCount + x.doorCount));
}

// Toplamı parçalara oranla böl; ağırlık yoksa sipariş sayısına göre.
function share(total: number, weights: number[], fallback: number[]): number[] {
  const w = weights.reduce((s, x) => s + Math.max(x, 0), 0) > EPSILON ? weights.map((x) => Math.max(x, 0)) : fallback;
  const sum = w.reduce((s, x) => s + x, 0);
  return w.map((x) => (sum > 0 ? (total * x) / sum : 0));
}

// Kapıda alınanın ödeme türüne göre dağılımı: Nakit / Kart / Yemek kartı (fişteki
// brüt tutar). Kodla yemek kartında sağlayıcı %10 keser → ayrı eksi satır; böylece
// satırların toplamı karttaki "Kapıda aldım" rakamıyla aynı olur.
const DOOR_LABELS: Record<string, string> = { cash: "Nakit", card: "Kart", meal_card: "Yemek kartı" };
const DOOR_ORDER = ["cash", "card", "meal_card"];

function doorParts(items: { method: string; amount: number }[], mealCut: number) {
  const sums = new Map<string, number>();
  for (const it of items) {
    const k = DOOR_LABELS[it.method] ? it.method : "other";
    sums.set(k, (sums.get(k) ?? 0) + it.amount);
  }
  const parts = [...sums.entries()]
    .filter(([, v]) => v > EPSILON)
    .sort(([a], [b]) => (DOOR_ORDER.indexOf(a) + 1 || 9) - (DOOR_ORDER.indexOf(b) + 1 || 9))
    .map(([k, amount]) => ({ label: DOOR_LABELS[k] ?? "Diğer", amount }));
  if (mealCut > EPSILON) parts.push({ label: "Yemek kartı %10", amount: -mealCut });
  return parts;
}

function tyDoorParts(orders: EndOfDayOrder[], mealCut: number) {
  return doorParts(
    orders
      .filter((o) => o.channel === "trendyol" && o.onDoor && o.status !== "cancelled")
      .map((o) => ({ method: o.method, amount: o.total })),
    mealCut,
  );
}

const fmtSigned = (v: number) => (v < 0 ? `−${formatCurrency(-v)}` : formatCurrency(v));

function BrandBadge({ letter, className }: { letter: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded-lg text-[13px] font-extrabold", className)}
    >
      {letter}
    </span>
  );
}

interface MoneyCell {
  key: string;
  label: string;
  amount: number;
  hint: string;
  tone: "bank" | "door";
  approx?: boolean;
  muted?: boolean;
  // Kapıda: ödeme türüne göre dağılım (gün sonu fişleriyle karşılaştırmak için).
  parts?: { label: string; amount: number }[];
}

interface AccountLine {
  key: string;
  name: string;
  color: string;
  bank: number;
  door: number;
}

function PlatformSummary({
  report,
  orders,
  selected,
  onSelect,
}: {
  report: EndOfDayReport;
  orders: EndOfDayOrder[];
  selected: string | undefined;
  onSelect: (key: string, name?: string) => void;
}) {
  const accs = useMemo(() => tyAccountAggs(orders), [orders]);
  if (!hasPlatformData(report)) return null;

  const ty = trendyolNet(report.trendyol);
  const tyOn = ty.available && ((report.trendyol?.orderCount ?? 0) > 0 || ty.total > EPSILON);
  const ys = report.yemeksepeti;
  const ysn = yemeksepetiNet(ys);
  const ysOn = !!ys && ysn.available;
  const tb = tyBreaks(report);
  // Sayılar hakediş dökümünden; o yoksa (eski kayıt) siparişlerden.
  const tyLive = orders.filter((o) => o.channel === "trendyol" && o.status !== "cancelled");
  const tyDoorCount = tb.door.count || tyLive.filter((o) => o.onDoor).length;
  const tyOnlineCount = tb.card.count + tb.ticket.count || tyLive.filter((o) => !o.onDoor).length;

  const tyBank = tyOn ? ty.bankNet : 0;
  const ysBank = ysOn ? ysn.bankNet : 0;
  const bankTotal = tyBank + ysBank;
  const both = tyOn && ysOn;
  const tyPct = both && bankTotal > EPSILON ? Math.min(Math.max((tyBank / bankTotal) * 100, 0), 100) : 0;

  // İkinci işletmeden sipariş geldiyse işletme başına satırlar.
  const accountLines: AccountLine[] =
    tyOn && accs.length >= 2
      ? (() => {
          const bank = share(ty.bankNet, accs.map((a) => a.bankEst), accs.map((a) => a.onlineCount + a.doorCount));
          const door = share(ty.onsiteNet, accs.map((a) => a.kasa), accs.map((a) => a.doorCount));
          return accs.map((a, i) => ({
            key: `ty-acc-${a.id}`,
            name: a.name,
            color: accountHex(a.color),
            bank: bank[i],
            door: door[i],
          }));
        })()
      : [];
  const singleName = accs.length === 1 ? accs[0].name : null;

  const cc = report.trendyol?.earnings?.creditCard;
  const receiptCount = tyOn ? (cc?.count ?? 0) : 0;
  const receiptPaid = cc ? (cc.customerPaid ?? cc.gross) : 0;
  const receiptAccs = accs.length >= 2 ? accs.filter((a) => a.receiptCount > 0) : [];

  return (
    <>
      {/* Platformlardan bankana yatacak — toplam */}
      <div className="flex flex-col gap-1 rounded-2xl bg-foreground px-4 pt-3.5 pb-3 text-background">
        <span className="text-xs font-medium opacity-75">Platformlardan bankana yatacak</span>
        <span className="text-[32px] leading-tight font-extrabold tracking-tight tabular-nums">
          {ysOn && ysn.estimated && "~"}
          {fmtSigned(bankTotal)}
        </span>
        {both && (
          <>
            <div className="mt-1.5 flex h-1.5 gap-0.75 overflow-hidden rounded-full">
              <span className="h-full rounded-full bg-orange-400" style={{ width: `${tyPct}%` }} />
              <span className="h-full flex-1 rounded-full bg-red-400" />
            </div>
            <div className="flex justify-between text-[11px] tabular-nums opacity-75">
              <span>Trendyol %{Math.round(tyPct)}</span>
              <span>Yemeksepeti %{100 - Math.round(tyPct)}</span>
            </div>
          </>
        )}
      </div>

      {tyOn && (
        <PlatformCard
          letter="T"
          name={singleName ? `Trendyol · ${singleName}` : "Trendyol"}
          count={report.trendyol?.orderCount ?? 0}
          headerClass="bg-orange-500"
          letterClass="bg-white text-orange-600"
          borderClass="border-orange-200 dark:border-orange-900"
          bank={{
            key: "ty-bank",
            label: "Bankaya yatacak",
            amount: ty.bankNet,
            hint: `${tyOnlineCount} online`,
            tone: "bank",
          }}
          door={{
            key: "ty-door",
            label: "Kapıda aldım",
            amount: ty.onsiteNet,
            hint: tyDoorCount > 0 ? `${tyDoorCount} kapıda` : "kapıda yok",
            tone: "door",
            muted: tyDoorCount === 0 && ty.onsiteNet <= EPSILON,
            parts: tyDoorParts(orders, tb.door.providerCut),
          }}
          accounts={accountLines}
          selected={selected}
          onSelect={onSelect}
        />
      )}

      {ysOn && (
        <PlatformCard
          letter="Y"
          name="Yemeksepeti"
          count={ys.orderCount}
          headerClass="bg-red-600"
          letterClass="bg-white text-red-600"
          borderClass="border-red-200 dark:border-red-900"
          bank={{
            key: "ys-bank",
            label: "Bankaya yatacak",
            amount: ysn.bankNet,
            hint: `${ys.online.count} online${ysn.estimated ? " · tahmini" : ""}`,
            tone: "bank",
            approx: ysn.estimated,
          }}
          door={{
            key: "ys-door",
            label: "Kapıda aldım",
            amount: ysn.onsiteNet,
            hint: ys.onDoor.count > 0 ? `${ys.onDoor.count} kapıda` : "kapıda yok",
            tone: "door",
            muted: ys.onDoor.count === 0,
            parts: doorParts(
              yemeksepetiMethods(ys)
                .filter((m) => m.onDoor)
                .map((m) => ({ method: m.key, amount: m.paid })),
              0,
            ),
          }}
          selected={selected}
          onSelect={onSelect}
        />
      )}

      {/* Nakit fiş — yalnız Trendyol online kredi kartı; her işletme kendi fişini keser */}
      {receiptCount > 0 && (
        <div
          className={cn(
            "flex flex-col rounded-2xl bg-amber-100/80 dark:bg-amber-950/40",
            selected === "ty-receipt" && "ring-2 ring-amber-400",
          )}
        >
          <button
            type="button"
            onClick={() => onSelect("ty-receipt")}
            aria-pressed={selected === "ty-receipt"}
            title={selected === "ty-receipt" ? "Liste filtresini kaldır" : "Siparişleri listede göster"}
            className="flex min-h-14 items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left transition-colors hover:bg-amber-200/50 dark:hover:bg-amber-900/30"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-background text-amber-600 dark:text-amber-400">
              <Receipt className="size-4.5" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm font-bold">Nakit fiş kes</span>
              <span className="truncate text-[11px] text-amber-900/80 dark:text-amber-200/80">
                Trendyol online kart · {receiptCount} sipariş
              </span>
            </span>
            <span className="text-xl font-extrabold tracking-tight whitespace-nowrap tabular-nums">
              {formatCurrency(receiptPaid)}
            </span>
          </button>
          {receiptAccs.length > 0 && (
            <div className="flex flex-col px-3.5 pb-2.5">
              {receiptAccs.map((a) => (
                <div key={a.id} className="flex items-center gap-2 py-0.5 text-xs">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: accountHex(a.color) }} />
                  <span className="min-w-0 flex-1 truncate">{a.name}</span>
                  <span className="text-amber-900/80 tabular-nums dark:text-amber-200/80">{a.receiptCount} sipariş</span>
                  <span className="w-20 text-right font-semibold tabular-nums">{formatCurrency(a.receipt)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function PlatformCard({
  letter,
  name,
  count,
  headerClass,
  letterClass,
  borderClass,
  bank,
  door,
  accounts = [],
  selected,
  onSelect,
}: {
  letter: string;
  name: string;
  count: number;
  headerClass: string;
  letterClass: string;
  borderClass: string;
  bank: MoneyCell;
  door: MoneyCell;
  accounts?: AccountLine[];
  selected: string | undefined;
  onSelect: (key: string, name?: string) => void;
}) {
  return (
    <div className={cn("overflow-hidden rounded-2xl border bg-card", borderClass)}>
      <div className={cn("flex items-center gap-2.5 px-3.5 py-2.5 text-white", headerClass)}>
        <BrandBadge letter={letter} className={letterClass} />
        <span className="min-w-0 flex-1 truncate text-[15px] font-bold">{name}</span>
        <span className="shrink-0 rounded-full bg-white/25 px-2.5 py-0.5 text-xs font-semibold tabular-nums">
          {count} sipariş
        </span>
      </div>
      <div className="grid grid-cols-2">
        <MoneyCellButton cell={bank} active={selected === bank.key} onSelect={onSelect} />
        <MoneyCellButton cell={door} active={selected === door.key} onSelect={onSelect} className="border-l" />
      </div>
      {accounts.length > 0 && (
        <div className="flex flex-col border-t px-1.5 py-1">
          <div className="flex gap-2 px-2 pt-0.5 pb-1 text-[11px] text-muted-foreground">
            <span className="flex-1">İşletme</span>
            <span className="w-22 text-right">Bankaya</span>
            <span className="w-20 text-right">Kapıda</span>
          </div>
          {accounts.map((a) => (
            <button
              key={a.key}
              type="button"
              onClick={() => onSelect(a.key, a.name)}
              aria-pressed={selected === a.key}
              className={cn(
                "flex min-h-10 items-center gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-muted/60 sm:min-h-0",
                selected === a.key && "bg-muted font-medium ring-1 ring-border",
              )}
            >
              <span className="size-2 shrink-0 rounded-full" style={{ background: a.color }} />
              <span className="min-w-0 flex-1 truncate">{a.name}</span>
              <span className="w-22 text-right font-semibold tabular-nums">{fmtSigned(a.bank)}</span>
              <span className="w-20 text-right font-semibold tabular-nums">{formatCurrency(a.door)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function MoneyCellButton({
  cell,
  active,
  onSelect,
  className,
}: {
  cell: MoneyCell;
  active: boolean;
  onSelect: (key: string) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(cell.key)}
      aria-pressed={active}
      title={active ? "Liste filtresini kaldır" : "Siparişleri listede göster"}
      className={cn(
        "flex min-w-0 flex-col gap-0.5 px-3.5 py-3 text-left transition-colors hover:bg-muted/50",
        active && "bg-muted",
        className,
      )}
    >
      <span
        className={cn(
          "text-xs font-semibold",
          cell.tone === "bank" ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400",
        )}
      >
        {cell.label}
      </span>
      <span
        className={cn(
          "truncate text-[22px] leading-tight font-extrabold tracking-tight tabular-nums",
          cell.muted && "text-muted-foreground/60",
        )}
      >
        {cell.approx && "~"}
        {fmtSigned(cell.amount)}
      </span>
      <span className="truncate text-[11px] text-muted-foreground">{cell.hint}</span>
      {cell.parts && cell.parts.length > 0 && (
        <span className="mt-1 flex flex-col gap-0.5 border-t pt-1.5">
          {cell.parts.map((p) => (
            <span key={p.label} className="flex justify-between gap-2 text-xs">
              <span className={cn("truncate", p.amount < 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground")}>
                {p.label}
              </span>
              <span className={cn("font-semibold whitespace-nowrap tabular-nums", p.amount < 0 && "text-rose-600 dark:text-rose-400")}>
                {fmtSigned(p.amount)}
              </span>
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

// Detay kartının başlığı (marka rengi) + "listede göster".
function DetailCard({
  letter,
  title,
  headerClass,
  letterClass,
  borderClass,
  listKey,
  selected,
  onSelect,
  children,
}: {
  letter: string;
  title: string;
  headerClass: string;
  letterClass: string;
  borderClass: string;
  listKey: string;
  selected: string | undefined;
  onSelect: (key: string) => void;
  children: React.ReactNode;
}) {
  const active = selected === listKey;
  return (
    <div className={cn("overflow-hidden rounded-2xl border bg-card", borderClass)}>
      <div className={cn("flex items-center gap-2.5 px-3.5 py-2 text-white", headerClass)}>
        <BrandBadge letter={letter} className={letterClass} />
        <span className="flex-1 text-[15px] font-bold">{title}</span>
      </div>
      <div className="flex flex-col gap-3.5 px-3.5 pt-3 pb-3">
        {children}
        <button
          type="button"
          onClick={() => onSelect(listKey)}
          aria-pressed={active}
          className={cn(
            "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold hover:bg-muted",
            active && "bg-muted ring-1 ring-border",
          )}
        >
          <ListFilter className="size-3.5" />
          {active ? "Liste filtresini kaldır" : "Siparişleri listede göster"}
        </button>
      </div>
    </div>
  );
}

// Renkli hesap kutusu (yeşil = bankaya, sarı = kapıda).
function CalcBox({ title, tone, steps }: { title: string; tone: "bank" | "door"; steps: Step[] }) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1 rounded-xl px-3 py-2.5",
        tone === "bank" ? "bg-emerald-50 dark:bg-emerald-950/30" : "bg-amber-50 dark:bg-amber-950/30",
      )}
    >
      <span
        className={cn(
          "text-[11px] font-bold tracking-wide uppercase",
          tone === "bank" ? "text-emerald-800 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300",
        )}
      >
        {title}
      </span>
      {steps.map((st) => (
        <div
          key={st.label}
          className={cn(
            "flex justify-between gap-3 text-[13px]",
            st.total && "mt-0.5 border-t border-current/15 pt-1 text-sm font-extrabold",
            !st.total && st.amount < 0 && "text-rose-700 dark:text-rose-400",
          )}
        >
          <span className="min-w-0">{st.label}</span>
          <span className="whitespace-nowrap tabular-nums">
            {st.amount < 0 ? `−${formatCurrency(-st.amount)}` : formatCurrency(st.amount)}
          </span>
        </div>
      ))}
    </div>
  );
}

// Alınan / kesinti / net tablosu (ödeme türüne göre).
function MethodTable({
  rows,
  total,
}: {
  rows: { key: string; label: string; count: number; paid: number; fees: number; net: number; approx?: boolean }[];
  total?: { paid: number; fees: number; net: number };
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] font-bold tracking-wide text-muted-foreground uppercase">Ödeme türüne göre</span>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-2.5 gap-y-1 text-xs tabular-nums">
        <span className="text-muted-foreground">Tür</span>
        <span className="text-right text-muted-foreground">Alınan</span>
        <span className="text-right text-muted-foreground">Kesinti</span>
        <span className="text-right text-muted-foreground">Net</span>
        {rows.map((m) => (
          <div key={m.key} className="contents">
            <span className="min-w-0 truncate">
              {m.label} <span className="text-muted-foreground">· {m.count}</span>
            </span>
            <span className="text-right">{formatCurrency(m.paid)}</span>
            <span className="text-right text-rose-600 dark:text-rose-400">
              {m.approx && "~"}−{formatCurrency(m.fees)}
            </span>
            <span className="text-right font-semibold">{formatCurrency(m.net)}</span>
          </div>
        ))}
        {total && rows.length > 1 && (
          <>
            <span className="mt-0.5 border-t pt-1 font-bold">Toplam</span>
            <span className="mt-0.5 border-t pt-1 text-right font-bold">{formatCurrency(total.paid)}</span>
            <span className="mt-0.5 border-t pt-1 text-right font-bold text-rose-600 dark:text-rose-400">
              −{formatCurrency(total.fees)}
            </span>
            <span className="mt-0.5 border-t pt-1 text-right font-bold">{formatCurrency(total.net)}</span>
          </>
        )}
      </div>
    </div>
  );
}

// Trendyol hesabı: ödeme türüne göre kesinti, bankaya yatacak nasıl çıktı,
// kapıda alınanlar (nakit/kart/kod), nakit fiş tutarı (indirim varsa).
function TrendyolDetailCard({
  report,
  orders,
  selected,
  onSelect,
}: {
  report: EndOfDayReport;
  orders: EndOfDayOrder[];
  selected: string | undefined;
  onSelect: (key: string) => void;
}) {
  const ty = trendyolNet(report.trendyol);
  if (!ty.available || ((report.trendyol?.orderCount ?? 0) === 0 && ty.total <= EPSILON)) return null;
  const tb = tyBreaks(report);
  const bank = addBreak(tb.card, tb.ticket);
  const cc = report.trendyol?.earnings?.creditCard;
  const receiptPaid = cc ? (cc.customerPaid ?? cc.gross) : 0;
  const receiptDiscount = cc && cc.customerPaid != null ? Math.max(cc.gross - cc.customerPaid, 0) : 0;
  const doorSubs = tySubs(orders, true);
  const methods = [
    { key: "card", label: "Online kart", b: tb.card },
    { key: "ticket", label: "Online yemek kartı", b: tb.ticket },
    { key: "door", label: "Kapıda", b: tb.door },
  ]
    .filter((m) => m.b.count > 0)
    .map((m) => ({
      key: m.key,
      label: m.label,
      count: m.b.count,
      paid: m.b.paid,
      fees: m.b.commission + m.b.providerCut,
      net: m.b.net,
    }));
  const sum = methods.reduce((a, m) => ({ paid: a.paid + m.paid, fees: a.fees + m.fees, net: a.net + m.net }), {
    paid: 0,
    fees: 0,
    net: 0,
  });
  const onlineCuts = bank.commission + bank.providerCut;

  return (
    <DetailCard
      letter="T"
      title="Trendyol · hesap"
      headerClass="bg-orange-500"
      letterClass="bg-white text-orange-600"
      borderClass="border-orange-200 dark:border-orange-900"
      listKey="ch-trendyol"
      selected={selected}
      onSelect={onSelect}
    >
      {tb.hasEarnings && methods.length > 0 && <MethodTable rows={methods} total={sum} />}

      {tb.hasEarnings && (
        <CalcBox
          title="Bankaya yatacak nasıl çıktı"
          tone="bank"
          steps={[
            { label: "Online ödenen", amount: bank.paid },
            ...(onlineCuts > EPSILON
              ? [
                  {
                    label: bank.providerCut > EPSILON ? "Online komisyon + yemek kartı %10" : "Online komisyon",
                    amount: -onlineCuts,
                  },
                ]
              : []),
            ...(ty.doorCommission > EPSILON
              ? [{ label: "Kapıda siparişlerin komisyonu", amount: -ty.doorCommission }]
              : []),
            { label: "= Bankaya yatacak", amount: ty.bankNet, total: true },
          ]}
        />
      )}

      {(doorSubs.length > 0 || ty.onsiteNet > EPSILON) && (
        <CalcBox
          title="Kapıda aldıkların"
          tone="door"
          steps={[
            ...doorSubs.map((s) => ({ label: `${s.label} · ${s.count} sipariş`, amount: s.amount })),
            ...(tb.door.providerCut > EPSILON
              ? [{ label: "Kodla yemek kartı kesintisi (%10)", amount: -tb.door.providerCut }]
              : []),
            { label: "= Kapıda aldım", amount: ty.onsiteNet, total: true },
          ]}
        />
      )}

      {cc && cc.count > 0 && receiptDiscount > EPSILON && (
        <CalcBox
          title="Nakit fiş tutarı"
          tone="door"
          steps={[
            { label: "Sipariş tutarı (indirimsiz)", amount: receiptPaid + receiptDiscount },
            { label: "Kampanya indirimi", amount: -receiptDiscount },
            { label: "= Fiş tutarı", amount: receiptPaid, total: true },
          ]}
        />
      )}
    </DetailCard>
  );
}

function YemeksepetiDetailCard({
  report,
  selected,
  onSelect,
}: {
  report: EndOfDayReport;
  selected: string | undefined;
  onSelect: (key: string) => void;
}) {
  const ys = report.yemeksepeti;
  if (!ys || !yemeksepetiNet(ys).available) return null;
  return (
    <DetailCard
      letter="Y"
      title="Yemeksepeti · hesap"
      headerClass="bg-red-600"
      letterClass="bg-white text-red-600"
      borderClass="border-red-200 dark:border-red-900"
      listKey="ch-yemeksepeti"
      selected={selected}
      onSelect={onSelect}
    >
      <YemeksepetiDetails ys={ys} />
    </DetailCard>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</span>
      {children}
    </div>
  );
}

// Yemeksepeti hesabı: ödeme türü başına alınan → kesinti → net, kesinti
// kalemleri, bankaya yatacak nasıl çıktı, kapıda alınan.
function YemeksepetiDetails({ ys }: { ys: NonNullable<EndOfDayReport["yemeksepeti"]> }) {
  const n = yemeksepetiNet(ys);
  const methods = yemeksepetiMethods(ys);
  const earned = methods.reduce((s, m) => s + m.net, 0);
  const breakdown: Step[] = [];
  if (ys.commission > EPSILON) breakdown.push({ label: "Komisyon", amount: -ys.commission });
  if (ys.joker > EPSILON) breakdown.push({ label: "Joker ücreti", amount: -ys.joker });
  if (ys.tax > EPSILON) breakdown.push({ label: "KDV (kesintilerin)", amount: -ys.tax });
  if (ys.otherFees > EPSILON) breakdown.push({ label: "Joker, KDV ve diğer (döküm bekleniyor)", amount: -ys.otherFees });
  if (ys.otherFees < -EPSILON) breakdown.push({ label: "Yemeksepeti'nin ödediği pay", amount: -ys.otherFees });
  if (ys.estimatedFees > EPSILON)
    breakdown.push({ label: `Tahmini kesinti · ${ys.estimatedCount} sipariş`, amount: -ys.estimatedFees });
  breakdown.push({ label: "Toplam kesinti", amount: -ys.fees, total: true });

  return (
    <>
      <MethodTable
        rows={methods.map((m) => ({
          key: m.key,
          label: m.label,
          count: m.count,
          paid: m.paid,
          fees: m.fees,
          net: m.net,
          approx: m.estimatedCount > 0,
        }))}
        total={{ paid: ys.customerPaid, fees: ys.fees, net: earned }}
      />

      <Section title="Kesinti kalemleri">
        <Steps steps={breakdown} />
      </Section>

      <CalcBox
        title="Bankaya yatacak nasıl çıktı"
        tone="bank"
        steps={[
          { label: "Online ödenen", amount: ys.online.paid },
          {
            label: ys.onDoor.count > 0 ? "Tüm siparişlerin kesintisi (kapıda dahil)" : "Kesintiler",
            amount: -ys.fees,
          },
          { label: "= Bankaya yatacak", amount: n.bankNet, total: true },
        ]}
      />

      {ys.onDoor.count > 0 && (
        <CalcBox
          title="Kapıda aldıkların"
          tone="door"
          steps={[{ label: `= Kapıda aldım · ${ys.onDoor.count} sipariş`, amount: n.onsiteNet, total: true }]}
        />
      )}

      {n.bankNet < -EPSILON && (
        <p className="text-xs text-rose-600 dark:text-rose-400">
          Kesinti online ödemelerden fazla: Yemeksepeti aradaki {formatCurrency(-n.bankNet)} tutarı senden alacak
          (sonraki ödemeden düşer).
        </p>
      )}
      {ys.vendorDiscount > EPSILON && (
        <p className="text-xs text-muted-foreground">
          Senin karşıladığın indirim {formatCurrency(ys.vendorDiscount)} müşterinin ödediğinden zaten düşülü.
        </p>
      )}
      {ys.estimatedCount > 0 && (
        <p className="text-xs text-muted-foreground">
          ~ {ys.estimatedCount} siparişin kesintisi henüz kesinleşmedi, tahmini. Kesinleşince kendiliğinden düzelir.
        </p>
      )}
    </>
  );
}

// İşletme rengi → nokta rengi (satır içi stil için).
const ACCOUNT_HEX: Record<string, string> = {
  orange: "#f97316",
  blue: "#3b82f6",
  green: "#22c55e",
  purple: "#a855f7",
  pink: "#ec4899",
  teal: "#14b8a6",
};
const accountHex = (c: string) => ACCOUNT_HEX[accountColor(c)];

function Notice({
  icon: Icon,
  tone,
  label,
  value,
  active,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tone: "warn" | "bad";
  label: string;
  value: string | null;
  active?: boolean;
  onClick?: () => void;
}) {
  if (value == null) return null;
  const color = tone === "warn" ? "text-amber-600 dark:text-amber-400" : "text-rose-600 dark:text-rose-400";
  return (
    <button
      type="button"
      disabled={!onClick}
      onClick={onClick}
      className={cn(
        "flex min-h-10 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm sm:min-h-0",
        onClick && "hover:bg-muted/60",
        active && "bg-muted ring-1 ring-border",
      )}
    >
      <Icon className={cn("size-3.5 shrink-0", color)} />
      <span className="min-w-0 flex-1 text-muted-foreground sm:truncate">{label}</span>
      <span className={cn("shrink-0 font-semibold whitespace-nowrap tabular-nums", color)}>{value}</span>
    </button>
  );
}

// Defter satırları: Trendyol (bankaya / kapıda) → kendi yöntemler → kurumsal.
function buildRows(report: EndOfDayReport, orders: EndOfDayOrder[]): Row[] {
  const rows: Row[] = [];
  const ty = trendyolNet(report.trendyol);
  const tb = tyBreaks(report);
  const bank = addBreak(tb.card, tb.ticket);
  const lines = report.trendyol?.lines ?? [];
  const tyCount = (group: "online" | "onsite") =>
    lines.filter((l) => l.group === group).reduce((s, l) => s + l.count, 0);
  const discountNote = (d: number) =>
    d > EPSILON ? `Kampanya indirimi ${formatCurrency(d)} müşterinin ödediğinden zaten düşülü.` : undefined;

  // Trendyol — Yemeksepeti ile aynı kural: kapıda siparişlerin komisyonu kasadan
  // değil, Trendyol'un yatıracağından düşülür. "kapıda" satırı kasadaki paranın
  // tamamı; komisyonun hepsi "bankaya" satırında. Toplam (eline geçen net) aynı.
  const hasDoor = tb.door.count > 0 || ty.onsiteNet > EPSILON;
  if (ty.available && (ty.onlineNet > EPSILON || ty.doorCommission > EPSILON)) {
    const steps: Step[] | undefined = tb.hasEarnings
      ? [
          { label: "Online ödenen", amount: bank.paid },
          ...(bank.commission > EPSILON ? [{ label: "Online siparişlerin komisyonu", amount: -bank.commission }] : []),
          ...(bank.providerCut > EPSILON ? [{ label: "Yemek kartı kesintisi (%10)", amount: -bank.providerCut }] : []),
          ...(ty.doorCommission > EPSILON
            ? [{ label: "Kapıda siparişlerin komisyonu", amount: -ty.doorCommission }]
            : []),
          { label: "Bankaya yatacak", amount: ty.bankNet, total: true },
        ]
      : undefined;
    rows.push({
      key: "ty-bank",
      label: "Trendyol · bankaya yatacak",
      count: tyCount("online") || bank.count,
      amount: ty.bankNet,
      color: "#f97316",
      icon: Landmark,
      scope: scopeFromKey("ty-bank"),
      steps,
      subs: tySubs(orders, false),
      subNote: discountNote(bank.discount),
    });
  }
  if (hasDoor && ty.onsiteNet > EPSILON)
    rows.push({
      key: "ty-door",
      label: "Trendyol · kapıda (kasada)",
      count: tyCount("onsite") || tb.door.count,
      amount: ty.onsiteNet,
      color: "#c2410c",
      icon: Hand,
      scope: scopeFromKey("ty-door"),
      steps: tb.hasEarnings
        ? [
            { label: "Kapıda alınan", amount: ty.doorPaid },
            ...(tb.door.providerCut > EPSILON
              ? [{ label: "Kodla yemek kartı kesintisi (%10)", amount: -tb.door.providerCut }]
              : []),
            { label: "Kasada olmalı", amount: ty.onsiteNet, total: true },
            { label: "Bu siparişlerin komisyonu (bankaya yatacaktan düşüldü)", amount: -ty.doorCommission },
            { label: "Kapıda siparişlerden net kazanç", amount: ty.doorNet, total: true },
          ]
        : undefined,
      subs: tySubs(orders, true),
      subNote: [
        "Komisyon kasadan çıkmaz; Trendyol yatıracağından düşer.",
        discountNote(tb.door.discount),
      ]
        .filter(Boolean)
        .join(" "),
    });

  // Yemeksepeti — para nerede: hesaba yatacak (bankaya) ile kasada (kapıda)
  // ayrı satır. Kapıda siparişlerin kesintisi Yemeksepeti'nin ödemesinden
  // düşülür → kesintinin tamamı "bankaya" satırında; kapıda satırı kasadaki
  // paranın TAMAMI (kasa sayımı bununla tutmalı). İki satırın toplamı = net kazanç.
  const ys = report.yemeksepeti;
  const ysn = yemeksepetiNet(ys);
  if (ys && ysn.available) {
    const est = ys.estimatedCount > 0 ? " (tahmini dahil)" : "";
    const bankSteps: Step[] = [
      { label: "Online ödenen", amount: ys.online.paid },
      { label: `Online siparişlerin kesintisi${est}`, amount: -ys.online.fees },
    ];
    if (ys.onDoor.count > 0)
      bankSteps.push({ label: `Kapıda siparişlerin kesintisi${est}`, amount: -ys.onDoor.fees });
    bankSteps.push({ label: "Hesabına yatacak", amount: ysn.bankNet, total: true });
    if (ys.online.count > 0 || ys.fees > EPSILON)
      rows.push({
        key: "ys-bank",
        label: "Yemeksepeti · hesaba yatacak",
        count: ys.online.count,
        amount: ysn.bankNet,
        color: "#dc2626",
        icon: Landmark,
        scope: scopeFromKey("ys-bank"),
        steps: bankSteps,
        subs: ysSubs(ys, "online"),
      });
    if (ys.onDoor.count > 0)
      rows.push({
        key: "ys-door",
        label: "Yemeksepeti · kapıda (kasada)",
        count: ys.onDoor.count,
        amount: ysn.onsiteNet,
        color: "#991b1b",
        icon: Hand,
        scope: scopeFromKey("ys-door"),
        steps: [
          { label: "Kapıda alınan · kasada olmalı", amount: ys.onDoor.paid },
          { label: `Bu siparişlerin kesintisi${est}`, amount: -ys.onDoor.fees },
          { label: "Kapıda siparişlerden net kazanç", amount: ys.onDoor.net, total: true },
        ],
        subs: ysSubs(ys, "onsite"),
        subNote:
          "Kesinti kasadan çıkmaz; Yemeksepeti hesaba yatıracağından düşer. Kasa sayımında kapıda alınanın tamamı olmalı.",
      });
  }

  const local = [...report.localPaymentBreakdown]
    .filter((r) => r.amount > EPSILON)
    .sort((a, b) => METHOD_ORDER.indexOf(a.key) - METHOD_ORDER.indexOf(b.key));
  for (const r of local) {
    const m = METHOD_META[r.key] ?? METHOD_META.other;
    const subs: SubLine[] = [];
    // Yemek kartı → marka marka (kendi siparişler).
    if (r.key === "meal_card") {
      const brands = new Map<string, SubLine>();
      for (const o of orders) {
        if (o.channel !== "own" || o.status === "cancelled") continue;
        // Bölünmüş ödemede yalnız yemek kartı parçası sayılır.
        for (const part of orderParts(o)) {
          if (part.method !== "meal_card") continue;
          const b = part.mealCardBrand ?? "Belirtilmemiş";
          const s = brands.get(b) ?? {
            label: b,
            count: 0,
            amount: 0,
            scope: scopeFromKey(`own-meal-${b}`),
          };
          s.count++;
          s.amount += part.amount;
          brands.set(b, s);
        }
      }
      subs.push(...[...brands.values()].sort((a, b) => b.amount - a.amount));
    }
    const isMeal = r.key === "meal_card";
    const cut = isMeal ? ownNet(report).mealCut : 0;
    const steps: Step[] | undefined = isMeal
      ? [
          { label: "Müşterilerin ödediği", amount: r.amount },
          { label: `Yemek kartı kesintisi (%${Math.round(MEAL_CARD_PROVIDER_CUT * 100)})`, amount: -cut },
          { label: "Sana kalan net", amount: r.amount - cut, total: true },
        ]
      : undefined;
    rows.push({
      key: `own-${r.key}`,
      label: m.short,
      count: r.count,
      amount: r.amount - cut,
      color: m.color,
      icon: m.icon,
      scope: scopeFromKey(`own-${r.key}`),
      steps,
      subs,
      subNote: isMeal ? "Kasa sayımında kesintisiz tutar girilir." : undefined,
    });
  }

  return rows;
}

// Trendyol alt satırları — sipariş arşivinden, müşterinin ödediği tutarla.
// onDoor=false → bankaya (online kart + online yemek kartı); true → kapıda.
function tySubs(orders: EndOfDayOrder[], onDoor: boolean): SubLine[] {
  const map = new Map<string, SubLine>();
  for (const o of orders) {
    if (o.channel !== "trendyol" || o.status === "cancelled" || o.onDoor !== onDoor) continue;
    const label =
      o.method === "meal_card"
        ? `Yemek kartı · ${o.mealCardBrand ?? "Diğer"}${onDoor ? " (kod)" : ""}`
        : o.method === "online"
          ? "Online kart"
          : (METHOD_META[o.method] ?? METHOD_META.other).short;
    const sub = map.get(label) ?? {
      label,
      count: 0,
      amount: 0,
      scope: o.method === "online" ? scopeFromKey("ty-receipt") : undefined,
    };
    sub.count++;
    sub.amount += o.total;
    map.set(label, sub);
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

function ysSubs(ys: NonNullable<EndOfDayReport["yemeksepeti"]>, group: "online" | "onsite"): SubLine[] {
  return ys.lines
    .filter((l) => l.group === group)
    .map((l) => ({ label: l.label, count: l.count, amount: l.gross }));
}

// Kurumsal fişler açık hesaptır: o gün kasaya girmez → "eline geçen net"e
// katılmaz, defterin altında ayrı satır olarak gösterilir.
function buildCorporateRow(report: EndOfDayReport): Row | null {
  if (report.corporateTotal <= EPSILON) return null;
  return {
    key: "corp",
    label: "Kurumsal",
    count: report.corporateVoucherCount,
    amount: report.corporateTotal,
    color: "#64748b",
    icon: Building2,
    subs: report.corporateBreakdown.map((c) => ({ label: c.name, count: c.count, amount: c.amount })),
    subNote:
      report.corporateOpen > EPSILON ? `${formatCurrency(report.corporateOpen)} henüz tahsil edilmedi.` : undefined,
  };
}
