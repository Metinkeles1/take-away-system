"use client";

import { useEffect, useState } from "react";
import { Bike, Calendar, MapPin, MessageSquareText, Phone, Timer, Wallet } from "lucide-react";

import { getYemeksepetiOrderDetail, type YemeksepetiOrderDetail } from "@/actions/yemeksepeti";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency } from "@/lib/utils";

function fmtDateTime(ts: number | null): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("tr-TR", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Istanbul",
  });
}

const minus = (n: number) => `− ${formatCurrency(n)}`;

// Yemeksepeti siparişinin detayı: içerik, adres, ödeme ve Yemeksepeti'nin
// kestiği kalemler (komisyon, joker, KDV) → eline kalan. orderId null → kapalı.
export function YemeksepetiOrderSheet({ orderId, onClose }: { orderId: string | null; onClose: () => void }) {
  const [fetched, setFetched] = useState<{ key: string; data: YemeksepetiOrderDetail | null } | null>(null);

  useEffect(() => {
    if (!orderId) return;
    let alive = true;
    getYemeksepetiOrderDetail(orderId).then((d) => {
      if (alive) setFetched({ key: orderId, data: d });
    });
    return () => {
      alive = false;
    };
  }, [orderId]);

  const loaded = fetched && fetched.key === orderId ? fetched : null;
  const d = loaded?.data ?? null;
  const m = d?.money;

  return (
    <Sheet open={!!orderId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        {!loaded ? (
          <div className="space-y-4 p-6">
            <SheetHeader className="sr-only">
              <SheetTitle>Yemeksepeti siparişi</SheetTitle>
              <SheetDescription>Sipariş detayı yükleniyor</SheetDescription>
            </SheetHeader>
            <Skeleton className="h-7 w-40" />
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : !d || !m ? (
          <div className="p-6">
            <SheetHeader className="p-0">
              <SheetTitle>Yemeksepeti siparişi</SheetTitle>
              <SheetDescription>Bu sipariş kayıtlarda bulunamadı.</SheetDescription>
            </SheetHeader>
          </div>
        ) : (
          <>
            <SheetHeader className="border-b pr-12">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="text-left">#{d.shortCode ?? d.orderId}</SheetTitle>
                <Badge variant={m.cancelled ? "destructive" : "secondary"} className="text-[10px]">
                  {d.status}
                </Badge>
                <Badge variant="outline" className="border-red-300 text-[10px] text-red-700 dark:border-red-900 dark:text-red-400">
                  Yemeksepeti
                </Badge>
              </div>
              <SheetDescription className="text-left">
                {d.customerName} · {fmtDateTime(d.placedAt)}
              </SheetDescription>
            </SheetHeader>

            <div className="space-y-5 p-4 sm:p-6">
              {/* Para */}
              <section className="rounded-lg border p-3">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  <Wallet className="size-3.5" /> Ödeme ve hakediş
                </div>
                {m.discount > 0 && <Row label="Sepet tutarı" value={formatCurrency(m.listPrice)} />}
                {m.vendorDiscount > 0 && <Row label="Senin karşıladığın indirim" value={minus(m.vendorDiscount)} />}
                {m.discount - m.vendorDiscount > 0.5 && (
                  <Row label="Yemeksepeti'nin karşıladığı indirim" value={minus(m.discount - m.vendorDiscount)} />
                )}
                <Row label="Müşterinin ödediği" value={formatCurrency(m.paid)} />
                <Row label="Ödeme" value={d.paymentLabel} />
                {!m.cancelled && (
                  <>
                    <Separator className="my-2" />
                    {m.final && m.commission != null ? (
                      <>
                        <Row
                          label={`Komisyon${m.commissionRate ? ` (%${m.commissionRate})` : ""}`}
                          value={minus(m.commission)}
                        />
                        {!!m.joker && <Row label="Joker ücreti" value={minus(m.joker)} />}
                        {!!m.tax && <Row label="KDV (kesintilerin)" value={minus(m.tax)} />}
                        {!!m.other && m.other > 0 && (
                          <Row label={m.detailed ? "Diğer kesinti" : "Joker, KDV ve diğer"} value={minus(m.other)} />
                        )}
                        {!!m.other && m.other < 0 && (
                          <Row label="Yemeksepeti'nin ödediği pay" value={`+ ${formatCurrency(-m.other)}`} />
                        )}
                      </>
                    ) : (
                      <Row label={m.final ? "Toplam kesinti" : "Tahmini kesinti"} value={minus(m.fees)} />
                    )}
                    <Separator className="my-2" />
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm font-semibold">Eline kalan</span>
                      <span className="text-lg font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                        {m.final ? "" : "~"}
                        {formatCurrency(m.net)}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {!m.final
                        ? "Tahmini: Yemeksepeti bu siparişin hesabını henüz kesinleştirmedi (genelde teslimden birkaç saat sonra). Kesinleşince gerçek tutar yazılır."
                        : m.onDoor
                          ? "Para kapıda alındı; kesinti Yemeksepeti'nin sana yapacağı ödemeden düşülür."
                          : `Yemeksepeti'nin ödemesiyle hesabına gelir${d.billingStatus === "PAID" ? " (ödendi)" : ""}.`}
                    </p>
                  </>
                )}
              </section>

              {/* İçerik */}
              <section>
                <h3 className="mb-2 text-sm font-semibold">Sipariş içeriği</h3>
                {d.note && (
                  <div className="mb-2 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
                    <MessageSquareText className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <p className="min-w-0 whitespace-pre-line wrap-break-word">{d.note}</p>
                  </div>
                )}
                {d.lines.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Ürün bilgisi yok.</p>
                ) : (
                  <ul className="divide-y rounded-lg border">
                    {d.lines.map((l, i) => (
                      <li key={i} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                        <span className="min-w-0">
                          <span className="font-medium tabular-nums">{l.quantity}×</span> {l.name}
                          {l.options.length > 0 && (
                            <span className="mt-0.5 block text-xs text-muted-foreground">{l.options.join(", ")}</span>
                          )}
                        </span>
                        <span className="shrink-0 text-muted-foreground tabular-nums">{formatCurrency(l.total)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {(d.address || d.district || d.phone) && (
                <section className="space-y-2">
                  {(d.address || d.district) && (
                    <div className="flex items-start gap-3 rounded-lg border p-3">
                      <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1 text-sm">
                        {d.address && <p className="font-medium">{d.address}</p>}
                        {d.district && <p className="text-muted-foreground">{d.district}</p>}
                      </div>
                    </div>
                  )}
                  {d.phone && (
                    <a
                      href={`tel:${d.phone}`}
                      className="flex items-center gap-3 rounded-lg border p-3 text-sm transition hover:bg-muted/50"
                    >
                      <Phone className="size-4 shrink-0 text-muted-foreground" />
                      <span className="tabular-nums">{d.phone}</span>
                    </a>
                  )}
                </section>
              )}

              <section className="grid grid-cols-2 gap-2">
                <Stat icon={Timer} label="Teslim süresi" value={d.durationMin != null ? `${d.durationMin} dk` : "—"} />
                <Stat icon={Bike} label="Kurye" value={d.courier ?? "—"} />
                <Stat icon={Calendar} label="Teslim anı" value={fmtDateTime(d.deliveredAt)} />
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-lg border p-3">
      <Icon className="mb-1 size-4 text-muted-foreground" />
      <p className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="text-sm font-semibold wrap-break-word">{value}</p>
    </div>
  );
}
