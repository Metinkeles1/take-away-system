"use client";

import { useState, useSyncExternalStore } from "react";
import { AlertTriangle, Banknote, ChevronRight, CreditCard, History, Landmark, Loader2, Ticket } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { CourierCashOrder, CourierCashRow, CourierCashState } from "@/actions/courierCash";
import { CashOrderDialog, ChannelChip, prefetchCashOrder } from "@/components/cash/CashOrderDialog";
import { CASH_CHANNEL, CASH_CHANNEL_ORDER } from "@/components/cash/channel";
import { hasTransfer, payParts, payText } from "@/components/cash/payMethods";
import { HandoverHistoryDialog } from "@/components/cash/HandoverHistoryDialog";
import { cn, formatCurrencyShort } from "@/lib/utils";
import type { Order } from "@/types";
import { isPlatformOrder } from "@/lib/orders/platform";
import { handOverCash } from "./orderActions";

interface Row {
  name: string; // "" = kurye belirtilmeden teslim edilmiş
  onRoad: number;
  carrying: Order[]; // üzerindeki paketler — en eski önce
  cash: CourierCashRow | null;
  alert: boolean;
}

// Telefonda para dökümü alttan açılır (başparmağa yakın), geniş ekranda sağdan.
const WIDE = "(min-width: 768px)";
export function useWide() {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(WIDE);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

// Kuryedeki para + kontrol bekleyen IBAN / yemek kartı.
const rowTotal = (c: CourierCashRow | null) => (c ? c.cash + c.card + c.iban + c.mealCard : 0);

const sinceMin = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));

function buildRows(couriers: string[], orders: Order[], cash: CourierCashState | null, now: number): Row[] {
  const names = new Set(couriers);
  cash?.rows.forEach((r) => names.add(r.courier));
  orders.forEach((o) => o.courier && names.add(o.courier));
  const alert = cash?.alert;

  return [...names]
    .map((name) => {
      const c = cash?.rows.find((r) => r.courier === name) ?? null;
      return {
        name,
        onRoad: orders.filter((o) => o.courier === name).length,
        carrying: orders
          .filter((o) => o.courier === name)
          .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
        cash: c,
        alert: !!c && !!alert && (c.cash >= alert.amount || sinceMin(c.oldestAt, now) >= alert.minutes),
      };
    })
    .sort((a, b) => Number(b.alert) - Number(a.alert) || rowTotal(b.cash) - rowTotal(a.cash) || b.onRoad - a.onRoad || a.name.localeCompare(b.name, "tr"));
}

export function CourierPanel({
  couriers,
  orders,
  cash,
  now,
  onChanged,
}: {
  couriers: string[];
  orders: Order[];
  cash: CourierCashState | null;
  now: number;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const rows = buildRows(couriers, orders, cash, now);
  const selected = open === null ? null : (rows.find((r) => r.name === open) ?? null);

  return (
    <>
      <div className="min-h-0 flex-1 divide-y overflow-y-auto">
        {rows.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">Kurye yok — Ayarlar’dan ekleyin</p>
        )}
        {rows.map((r) => {
          const total = rowTotal(r.cash);
          const transfer = (r.cash?.iban ?? 0) + (r.cash?.mealCard ?? 0);
          return (
            <button
              key={r.name || "_"}
              type="button"
              onClick={() => setOpen(r.name)}
              className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-foreground/5 active:bg-foreground/8"
            >
              <span
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
                  r.onRoad > 0 ? "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300" : "bg-muted text-muted-foreground",
                )}
              >
                {(r.name || "?")[0].toLocaleUpperCase("tr")}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{r.name || "Kuryesiz teslim"}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {r.onRoad > 0 ? (
                    <>
                      {r.carrying.map((o) => `#${isPlatformOrder(o) ? (o.orderCode ?? String(o.orderNumber)).slice(-5) : o.orderNumber}`).join(" ")}
                      <span className="text-muted-foreground/70">
                        {" "}· en eski {Math.max(0, Math.floor((now - new Date(r.carrying[0].createdAt).getTime()) / 60000))} dk
                      </span>
                    </>
                  ) : (
                    "Boşta"
                  )}
                </p>
              </div>
              <div className="shrink-0 text-right">
                {total > 0 ? (
                  <>
                    <p className={cn("text-sm font-bold tabular-nums", r.alert && "text-rose-600 dark:text-rose-400")}>
                      {formatCurrencyShort(total)}
                    </p>
                    <p className={cn("flex items-center justify-end gap-1 text-xs", r.alert ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground")}>
                      {r.alert && <AlertTriangle className="size-3" />}
                      {r.cash!.orderCount} teslim
                      {transfer > 0 && (
                        <span className="text-sky-700 dark:text-sky-300"> · IBAN/YK {formatCurrencyShort(transfer)}</span>
                      )}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">Para yok</p>
                )}
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" />
            </button>
          );
        })}
      </div>

      <CashSheet row={selected} now={now} onClose={() => setOpen(null)} onChanged={onChanged} />
    </>
  );
}

// Kuryenin üzerindeki paranın sipariş sipariş dökümü + "teslim aldım".
function CashSheet({
  row,
  now,
  onClose,
  onChanged,
}: {
  row: Row | null;
  now: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const wide = useWide();
  const [busy, setBusy] = useState<string | null>(null);
  const [detail, setDetail] = useState<CourierCashOrder | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const items = row?.cash?.orders ?? [];

  // Kanal bazında döküm — hangi platformdan ne kadar para kuryede.
  const byChannel = CASH_CHANNEL_ORDER.map((src) => {
    const list = items.filter((o) => o.source === src);
    return { src, count: list.length, sum: list.reduce((s, o) => s + o.amount, 0) };
  }).filter((c) => c.count > 0);

  const take = async (refs: typeof items, key: string) => {
    if (!row) return;
    setBusy(key);
    try {
      const res = await handOverCash(row.name, refs);
      if (res.ok) {
        const sum = refs.reduce((s, o) => s + o.amount, 0);
        toast.success(`${row.name || "Kuryesiz"} — ${formatCurrencyShort(sum)} onaylandı`);
        setDetail(null);
      } else toast.error(res.error ?? "Kaydedilemedi");
      onChanged();
    } catch {
      toast.error("Kaydedilemedi");
    } finally {
      setBusy(null);
    }
  };

  // IBAN payı olan sipariş "sadece nakit"e girmez — IBAN onaylanmış sayılmasın.
  const cashOnly = items.filter((o) => o.cash > 0 && !hasTransfer(o));
  const mixed = cashOnly.length > 0 && cashOnly.length < items.length;
  // IBAN henüz hesaba düşmediyse: kuryenin parasını al, IBAN'lı siparişler beklesin.
  const inHand = items.filter((o) => !hasTransfer(o));
  const transferMixed = inHand.length > 0 && inHand.length < items.length;

  // Üst kutular: nakit/kart her zaman, IBAN ve yemek kartı varsa.
  const tiles = [
    { key: "cash", label: "Nakit", icon: <Banknote className="size-3.5 text-emerald-600" />, value: row?.cash?.cash ?? 0, always: true },
    { key: "card", label: "Kapıda kart", icon: <CreditCard className="size-3.5 text-sky-600" />, value: row?.cash?.card ?? 0, always: true },
    { key: "iban", label: "IBAN (hesabı kontrol et)", icon: <Landmark className="size-3.5 text-indigo-600" />, value: row?.cash?.iban ?? 0, always: false },
    { key: "meal", label: "Yemek kartı", icon: <Ticket className="size-3.5 text-violet-600" />, value: row?.cash?.mealCard ?? 0, always: false },
  ].filter((t) => t.always || t.value > 0);

  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side={wide ? "right" : "bottom"}
        className={cn("gap-0 p-0", wide ? "w-full sm:max-w-md" : "max-h-[85dvh] rounded-t-2xl")}
      >
        {row && (
          <>
            <SheetHeader className="border-b p-4 pr-12">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <SheetTitle>{row.name || "Kuryesiz teslim"}</SheetTitle>
                  <SheetDescription>
                    {row.onRoad > 0 ? `${row.onRoad} paket üzerinde · ` : ""}
                    kasaya teslim edilmemiş para
                  </SheetDescription>
                </div>
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => setHistoryOpen(true)}>
                  <History className="size-4" />
                  Geçmiş
                </Button>
              </div>
            </SheetHeader>

            <div className="grid grid-cols-2 border-b [&>*:nth-child(even)]:border-l [&>*:nth-child(n+3)]:border-t">
              {tiles.map((t) => (
                <div key={t.key} className="px-4 py-3">
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {t.icon} {t.label}
                  </p>
                  <p className="text-lg font-bold tabular-nums">{formatCurrencyShort(t.value)}</p>
                </div>
              ))}
            </div>

            {byChannel.length > 1 && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 border-b px-4 py-2 text-xs tabular-nums text-muted-foreground">
                {byChannel.map((c) => (
                  <span key={c.src} className="flex items-center gap-1.5">
                    <ChannelChip source={c.src} />
                    {c.count} · <b className="text-foreground">{formatCurrencyShort(c.sum)}</b>
                  </span>
                ))}
              </div>
            )}

            {items.length === 0 ? (
              <p className="flex-1 px-4 py-12 text-center text-sm text-muted-foreground">Üzerinde teslim edilmemiş para yok</p>
            ) : (
              <>
                <div className="min-h-0 flex-1 divide-y overflow-y-auto">
                  {items.map((o) => {
                    const key = `${o.source}:${o.ref}`;
                    const main = payParts(o)[0]?.kind;
                    const transferOnly = o.cash + o.card <= 0;
                    return (
                      <div key={key} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-foreground/5">
                        <button
                          type="button"
                          onClick={() => setDetail(o)}
                          onPointerEnter={() => void prefetchCashOrder(o)}
                          onPointerDown={() => void prefetchCashOrder(o)}
                          title={`${CASH_CHANNEL[o.source].name} siparişinin içeriği`}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                        >
                          {main === "iban" ? (
                            <Landmark className="size-4 shrink-0 text-indigo-600" />
                          ) : main === "mealCard" ? (
                            <Ticket className="size-4 shrink-0 text-violet-600" />
                          ) : o.method === "cash" ? (
                            <Banknote className="size-4 shrink-0 text-emerald-600" />
                          ) : (
                            <CreditCard className="size-4 shrink-0 text-sky-600" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="flex items-center gap-1.5 text-sm">
                              <ChannelChip source={o.source} />
                              <span className="font-semibold tabular-nums">#{o.orderNumber.slice(-5)}</span>
                              <span className="truncate text-muted-foreground">{o.customer}</span>
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {sinceMin(o.deliveredAt, now)} dk önce teslim
                              {(o.split || hasTransfer(o)) && ` · ${payText(o, formatCurrencyShort)}`}
                            </p>
                          </div>
                          <span className="shrink-0 text-sm font-semibold tabular-nums">{formatCurrencyShort(o.amount)}</span>
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" />
                        </button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-10 shrink-0 px-3 md:h-8 md:px-2"
                          disabled={busy !== null}
                          onClick={() => void take([o], key)}
                        >
                          {busy === key ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : transferOnly && (o.iban ?? 0) > 0 ? (
                            "Geldi"
                          ) : (
                            "Aldım"
                          )}
                        </Button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-col gap-2 border-t p-4">
                  <Button className="h-11" disabled={busy !== null} onClick={() => void take(items, "all")}>
                    {busy === "all" && <Loader2 className="size-4 animate-spin" />}
                    Hepsini teslim aldım · {formatCurrencyShort(items.reduce((s, o) => s + o.amount, 0))}
                  </Button>
                  {transferMixed && (
                    <Button variant="outline" className="h-11" disabled={busy !== null} onClick={() => void take(inHand, "inhand")}>
                      IBAN / yemek kartı hariç aldım · {formatCurrencyShort(inHand.reduce((s, o) => s + o.amount, 0))}
                    </Button>
                  )}
                  {mixed && (
                    <Button variant="outline" className="h-11" disabled={busy !== null} onClick={() => void take(cashOnly, "cash")}>
                      Sadece nakiti aldım · {formatCurrencyShort(cashOnly.reduce((s, o) => s + o.cash, 0))}
                    </Button>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </SheetContent>
      <HandoverHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        courier={row?.name ?? ""}
        onChanged={onChanged}
      />
      <CashOrderDialog
        order={detail}
        onClose={() => setDetail(null)}
        taking={detail ? busy === `${detail.source}:${detail.ref}` : false}
        onTake={(o) => void take([o], `${o.source}:${o.ref}`)}
      />
    </Sheet>
  );
}
