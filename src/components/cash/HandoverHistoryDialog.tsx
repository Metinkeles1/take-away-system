"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";

import {
  getHandoverItems,
  getHandoverLog,
  undoHandover,
  type HandoverItem,
  type HandoverLogEntry,
} from "@/actions/cashHandoverLog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, formatCurrency } from "@/lib/utils";
import { ChannelChip } from "./CashOrderDialog";
import { PAY_LABEL, type PayKind } from "./payMethods";

const dateTimeOf = (iso: string) =>
  new Date(iso).toLocaleString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Istanbul",
  });

function itemPay(i: HandoverItem) {
  const parts = (["cash", "card", "iban", "mealCard"] as PayKind[])
    .map((k) => ({ k, a: i[k] }))
    .filter((p) => p.a > 0);
  return parts.map((p) => `${PAY_LABEL[p.k]} ${formatCurrency(p.a)}`).join(" + ");
}

const itemTotal = (i: HandoverItem) => i.cash + i.card + i.iban + i.mealCard;

type Confirm = { entry: HandoverLogEntry; item: HandoverItem | null };

// Teslim geçmişi: her "Aldım / Teslim aldım" bir satır. Açınca hangi siparişlerin
// alındığı görünür; yanlış alınan sipariş "Geri al" ile tekrar kuryeye düşer.
// courier verilirse yalnız o kuryenin teslimleri.
export function HandoverHistoryDialog({
  open,
  onOpenChange,
  courier,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  courier?: string;
  onChanged?: () => void;
}) {
  const [entries, setEntries] = useState<HandoverLogEntry[] | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [legacy, setLegacy] = useState<Record<string, HandoverItem[]>>({});
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    getHandoverLog({ courier, limit: 100 }).then(setEntries, () => setEntries([]));
  }, [courier]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const toggle = (e: HandoverLogEntry) => {
    const next = expanded === e.id ? null : e.id;
    setExpanded(next);
    if (next && !e.items && !legacy[e.id]) {
      getHandoverItems(e.id).then(
        (items) => setLegacy((m) => ({ ...m, [e.id]: items })),
        () => setLegacy((m) => ({ ...m, [e.id]: [] })),
      );
    }
  };

  const runUndo = async () => {
    if (!confirm) return;
    setBusy(true);
    const { entry, item } = confirm;
    const res = await undoHandover(entry.id, item ? [{ source: item.source, ref: item.ref }] : undefined);
    setBusy(false);
    setConfirm(null);
    if (!res.ok) {
      toast.error(res.error ?? "Geri alınamadı");
      return;
    }
    toast.success(
      item ? `#${item.orderNumber.slice(-5)} geri alındı — tekrar kuryede` : `${res.count} sipariş geri alındı — tekrar kuryede`,
    );
    setLegacy((m) => {
      const n = { ...m };
      delete n[entry.id];
      return n;
    });
    load();
    onChanged?.();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] grid-cols-1 overflow-x-hidden overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{courier !== undefined ? `${courier || "Kuryesiz"} — teslim geçmişi` : "Teslim geçmişi"}</DialogTitle>
          <DialogDescription>
            Ne zaman, hangi siparişler alındı. Yanlış alınanı açıp “Geri al” deyin; sipariş tekrar kuryeye düşer.
          </DialogDescription>
        </DialogHeader>

        {entries === null ? (
          <div className="space-y-2">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-12 w-full rounded-lg" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Henüz teslim kaydı yok.</p>
        ) : (
          <ul className="min-w-0 divide-y rounded-lg text-sm ring-1 ring-foreground/8">
            {entries.map((h) => {
              const open = expanded === h.id;
              const items = h.items ?? legacy[h.id] ?? null;
              const activeCount = items ? items.filter((i) => !i.undoneAt).length : h.orderCount;
              return (
                <li key={h.id} className={cn(h.undoneAt && "opacity-60")}>
                  <button
                    type="button"
                    onClick={() => toggle(h)}
                    className="flex w-full cursor-pointer items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-foreground/5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-medium">{h.courier}</span>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{dateTimeOf(h.at)}</span>
                      </div>
                      <div className="flex flex-wrap justify-between gap-x-3 text-xs tabular-nums text-muted-foreground">
                        <span>
                          {h.undoneAt ? (
                            "Tamamı geri alındı"
                          ) : (
                            <>
                              {h.orderCount} sipariş · nakit {formatCurrency(h.expectedCash)} · kart{" "}
                              {formatCurrency(h.expectedCard)}
                              {h.expectedIban > 0 && ` · IBAN ${formatCurrency(h.expectedIban)}`}
                              {h.expectedMealCard > 0 && ` · yemek kartı ${formatCurrency(h.expectedMealCard)}`}
                            </>
                          )}
                        </span>
                        {h.cashDiff !== 0 && !h.undoneAt && (
                          <span
                            className={cn(
                              "font-semibold",
                              h.cashDiff < 0 ? "text-rose-600 dark:text-rose-400" : "text-amber-600 dark:text-amber-400",
                            )}
                          >
                            {h.cashDiff < 0 ? "eksik" : "fazla"} {formatCurrency(Math.abs(h.cashDiff))}
                          </span>
                        )}
                      </div>
                      {h.note && <p className="mt-0.5 text-xs italic text-muted-foreground">{h.note}</p>}
                    </div>
                    <ChevronDown
                      className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
                    />
                  </button>

                  {open && (
                    <div className="border-t bg-muted/30 px-3 py-2">
                      {items === null ? (
                        <Skeleton className="h-8 w-full" />
                      ) : items.length === 0 ? (
                        <p className="py-2 text-center text-xs text-muted-foreground">Sipariş bulunamadı.</p>
                      ) : (
                        <>
                          <ul className="divide-y text-xs">
                            {items.map((i) => (
                              <li
                                key={`${i.source}:${i.ref}`}
                                className={cn("flex items-center gap-2 py-1.5", i.undoneAt && "text-muted-foreground")}
                              >
                                <ChannelChip source={i.source} />
                                <div className="min-w-0 flex-1">
                                  <p className={cn("truncate", i.undoneAt && "line-through")}>
                                    <b className="tabular-nums">#{i.orderNumber.slice(-5)}</b>
                                    {i.customer && <span className="text-muted-foreground"> · {i.customer}</span>}
                                  </p>
                                  <p className="break-words tabular-nums text-muted-foreground">
                                    {i.undoneAt ? `Geri alındı ${dateTimeOf(i.undoneAt)}` : itemPay(i)}
                                  </p>
                                </div>
                                <span className={cn("shrink-0 font-semibold tabular-nums", i.undoneAt && "line-through")}>
                                  {formatCurrency(itemTotal(i))}
                                </span>
                                {!i.undoneAt && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 shrink-0 px-2 text-rose-600 hover:text-rose-700 dark:text-rose-400"
                                    aria-label="Geri al"
                                    onClick={() => setConfirm({ entry: h, item: i })}
                                  >
                                    <Undo2 className="size-3.5" />
                                    <span className="hidden sm:inline">Geri al</span>
                                  </Button>
                                )}
                              </li>
                            ))}
                          </ul>
                          {activeCount > 1 && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="mt-2 w-full text-rose-600 dark:text-rose-400"
                              onClick={() => setConfirm({ entry: h, item: null })}
                            >
                              <Undo2 className="size-3.5" />
                              Bu teslimin tamamını geri al
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && !busy && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.item ? `#${confirm.item.orderNumber.slice(-5)} geri alınsın mı?` : "Teslimin tamamı geri alınsın mı?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.item
                ? `${formatCurrency(itemTotal(confirm.item))} tekrar ${confirm.entry.courier} üzerinde görünecek. Geçmişte "geri alındı" olarak kalır.`
                : `Bu teslimdeki tüm siparişler tekrar ${confirm?.entry.courier ?? ""} üzerinde görünecek.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Vazgeç</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void runUndo();
              }}
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              Geri al
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
