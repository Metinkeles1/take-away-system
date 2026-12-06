"use client";

import { useEffect, useReducer, useState } from "react";
import { Banknote, CreditCard, Landmark, Loader2, MapPin, MessageSquareText, Phone, Ticket } from "lucide-react";

import { getCashOrderDetail, type CashOrderDetail, type CourierCashOrder } from "@/actions/courierCash";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, formatCurrency } from "@/lib/utils";
import { CASH_CHANNEL } from "./channel";

const timeOf = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Istanbul" })
    : "—";

// Teslim edilmiş siparişin içeriği değişmez → bir kez çekilir, sonra anında açılır.
// Satıra fare gelince / dokununca önden çekilir; pencere çoğu zaman dolu açılır
// (iskelet → içerik geçişindeki boyut zıplaması olmaz).
const cache = new Map<string, CashOrderDetail | null>();
const inflight = new Map<string, Promise<void>>();
const keyOf = (o: Pick<CourierCashOrder, "source" | "ref">) => `${o.source}:${o.ref}`;

export function prefetchCashOrder(o: Pick<CourierCashOrder, "source" | "ref">): Promise<void> {
  const k = keyOf(o);
  if (cache.has(k)) return Promise.resolve();
  let p = inflight.get(k);
  if (!p) {
    p = getCashOrderDetail(o.source, o.ref)
      .then(
        (d) => void cache.set(k, d),
        () => {}, // hata önbelleğe yazılmaz; sonraki açılışta yeniden denenir
      )
      .finally(() => inflight.delete(k));
    inflight.set(k, p);
  }
  return p;
}

export function ChannelChip({ source, full, className }: { source: CourierCashOrder["source"]; full?: boolean; className?: string }) {
  const c = CASH_CHANNEL[source];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] leading-none font-bold tracking-wide",
        c.chip,
        className,
      )}
    >
      {full ? c.name : c.short}
    </span>
  );
}

// Kuryedeki paranın bir siparişi: ne geldi, kime gitti, kuryeden ne alınacak.
// order null → kapalı. onTake verilirse altta "teslim aldım" düğmesi çıkar.
export function CashOrderDialog({
  order,
  onClose,
  onTake,
  taking,
}: {
  order: CourierCashOrder | null;
  onClose: () => void;
  onTake?: (o: CourierCashOrder) => void;
  taking?: boolean;
}) {
  const key = order ? keyOf(order) : null;
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [failedKey, setFailedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!order || !key || cache.has(key)) return;
    let alive = true;
    prefetchCashOrder(order).then(() => {
      if (!alive) return;
      if (cache.has(key)) rerender();
      else setFailedKey(key);
    });
    return () => {
      alive = false;
    };
  }, [order, key]);

  const loaded = !!key && (cache.has(key) || failedKey === key);
  const d = key ? (cache.get(key) ?? null) : null;

  return (
    <Dialog open={!!order} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-md">
        {order && (
          <>
            <DialogHeader className="border-b p-4 pr-12 text-left">
              <DialogTitle className="flex items-center gap-2">
                <ChannelChip source={order.source} full />
                <span className="tabular-nums">#{order.orderNumber.slice(-6)}</span>
              </DialogTitle>
              <DialogDescription>
                {timeOf(d?.placedAt ?? null) !== "—" && `Sipariş ${timeOf(d?.placedAt ?? null)} · `}
                Teslim {timeOf(order.deliveredAt)}
                {d?.courier ? ` · ${d.courier}` : ""}
              </DialogDescription>
            </DialogHeader>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              {/* Kuryeden alınacak — asıl soru bu */}
              <div className="rounded-lg bg-muted/50 px-3 py-2.5">
                <p className="text-xs text-muted-foreground">
                  {order.cash + order.card > 0 ? "Kuryeden alınacak" : "Hesaba gelmesi gereken"}
                </p>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xl font-bold tabular-nums">{formatCurrency(order.amount)}</p>
                  <p className="flex items-center gap-3 text-sm tabular-nums">
                    {order.cash > 0 && (
                      <span className="flex items-center gap-1">
                        <Banknote className="size-4 text-emerald-600" /> Nakit
                        {order.split && ` ${formatCurrency(order.cash)}`}
                      </span>
                    )}
                    {order.card > 0 && (
                      <span className="flex items-center gap-1">
                        <CreditCard className="size-4 text-sky-600" /> Kart
                        {order.split && ` ${formatCurrency(order.card)}`}
                      </span>
                    )}
                    {(order.iban ?? 0) > 0 && (
                      <span className="flex items-center gap-1">
                        <Landmark className="size-4 text-indigo-600" /> IBAN
                        {order.split && ` ${formatCurrency(order.iban ?? 0)}`}
                      </span>
                    )}
                    {(order.mealCard ?? 0) > 0 && (
                      <span className="flex items-center gap-1">
                        <Ticket className="size-4 text-violet-600" /> Yemek kartı
                        {order.split && ` ${formatCurrency(order.mealCard ?? 0)}`}
                      </span>
                    )}
                  </p>
                </div>
              </div>

              {!loaded ? (
                <div className="min-h-56 space-y-2">
                  <Skeleton className="h-5 w-3/4" />
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-5 w-1/2" />
                  <Skeleton className="h-16 w-full" />
                </div>
              ) : !d ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Sipariş içeriği bulunamadı.</p>
              ) : (
                <>
                  <section>
                    <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Ürünler
                    </h3>
                    {d.lines.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Ürün bilgisi gelmemiş.</p>
                    ) : (
                      <ul className="divide-y rounded-lg text-sm ring-1 ring-foreground/8">
                        {d.lines.map((l, i) => (
                          <li key={i} className="flex gap-2 px-3 py-2">
                            <span className="w-7 shrink-0 font-semibold tabular-nums">{l.quantity}×</span>
                            <div className="min-w-0 flex-1">
                              <p className="font-medium">{l.name}</p>
                              {l.options.length > 0 && (
                                <p className="text-xs text-muted-foreground">{l.options.join(" · ")}</p>
                              )}
                            </div>
                            {l.total > 0 && (
                              <span className="shrink-0 tabular-nums text-muted-foreground">{formatCurrency(l.total)}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}

                    <dl className="mt-2 space-y-0.5 text-sm tabular-nums">
                      {d.subtotal != null && (d.discount > 0 || d.deliveryFee > 0) && (
                        <div className="flex justify-between text-muted-foreground">
                          <dt>Ara toplam</dt>
                          <dd>{formatCurrency(d.subtotal)}</dd>
                        </div>
                      )}
                      {d.discount > 0 && (
                        <div className="flex justify-between text-muted-foreground">
                          <dt>İndirim</dt>
                          <dd>− {formatCurrency(d.discount)}</dd>
                        </div>
                      )}
                      {d.deliveryFee > 0 && (
                        <div className="flex justify-between text-muted-foreground">
                          <dt>Teslimat</dt>
                          <dd>{formatCurrency(d.deliveryFee)}</dd>
                        </div>
                      )}
                      <div className="flex justify-between font-semibold">
                        <dt>Müşterinin ödediği</dt>
                        <dd>{formatCurrency(d.total)}</dd>
                      </div>
                    </dl>
                  </section>

                  <section className="space-y-1.5 text-sm">
                    <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Müşteri</h3>
                    <p className="font-medium">{d.customerName}</p>
                    {d.phone && (
                      <a href={`tel:${d.phone}`} className="flex items-center gap-2 text-muted-foreground hover:text-foreground">
                        <Phone className="size-3.5 shrink-0" /> {d.phone}
                      </a>
                    )}
                    {d.address && (
                      <p className="flex gap-2 text-muted-foreground">
                        <MapPin className="mt-0.5 size-3.5 shrink-0" /> {d.address}
                      </p>
                    )}
                    {d.note && (
                      <p className="flex gap-2 rounded-md bg-amber-500/10 px-2 py-1.5 text-amber-800 dark:text-amber-300">
                        <MessageSquareText className="mt-0.5 size-3.5 shrink-0" /> {d.note}
                      </p>
                    )}
                  </section>
                </>
              )}
            </div>

            <DialogFooter className="m-0 border-t p-4">
              <Button variant="outline" onClick={onClose}>
                Kapat
              </Button>
              {onTake && (
                <Button disabled={taking} onClick={() => onTake(order)}>
                  {taking && <Loader2 className="size-4 animate-spin" />}
                  Bu siparişi teslim aldım · {formatCurrency(order.amount)}
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
