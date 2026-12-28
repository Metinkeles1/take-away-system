"use client";

import Link from "next/link";

import { type FollowUpOrder, type KomutaFollowUp } from "@/actions/komutaFollowUp";
import { type DashboardPeriod } from "@/lib/dashboardPeriods";
import { formatCurrency } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useKomutaFilters } from "../KomutaShell";
import { useKomutaQuery } from "../useKomutaQuery";

function when(iso: string, withDate: boolean): string {
  return new Date(iso).toLocaleString("tr-TR", {
    ...(withDate ? { day: "numeric", month: "short" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Istanbul",
  });
}

// Takip: pinlenmeden teslim edilen siparişler + seçilen dönemde açılan açık hesaplar.
export function FollowUp({ period, dayOffset }: { period: DashboardPeriod; dayOffset: number }) {
  const { refreshKey } = useKomutaFilters();
  const { data } = useKomutaQuery<KomutaFollowUp>("followUp", [period, dayOffset], { refreshKey });
  const withDate = period !== "day";

  return (
    <div className="flex flex-col gap-4">
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Card className="min-w-0 gap-3">
          <CardHeader>
            <CardTitle>Pinlenmemiş siparişler{data ? ` (${data.unpinned.length})` : ""}</CardTitle>
            <CardDescription>
              {data
                ? `Teslim edilen ${data.deliveredCount} siparişten ${data.unpinned.length} tanesinin adresinde pin yok.`
                : "Teslim edildi ama adresin konumu kayıtlı değil."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {data && data.unpinnedByCourier.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {data.unpinnedByCourier.map((c) => (
                  <li
                    key={c.name}
                    className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 tabular-nums dark:bg-amber-950/40 dark:text-amber-300"
                  >
                    {c.name}: <b>{c.unpinned}</b> / {c.delivered} paket
                  </li>
                ))}
              </ul>
            )}
            <Rows orders={data?.unpinned} empty="Pinlenmemiş sipariş yok." withDate={withDate} />
          </CardContent>
        </Card>

        <Card className="min-w-0 gap-3">
          <CardHeader>
            <CardTitle>Açılan açık hesaplar{data ? ` (${data.openAccounts.length})` : ""}</CardTitle>
            <CardDescription>
              {data
                ? `Toplam ${formatCurrency(data.openedTotal)} · kalan ${formatCurrency(data.remainingTotal)}`
                : "Seçilen dönemde ödemesi alınmadan kapanan siparişler."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Rows
              orders={data?.openAccounts}
              empty="Bu dönemde açık hesap açılmadı."
              withDate={withDate}
              right={(o) => (
                <span className="shrink-0 text-right text-sm font-semibold tabular-nums">
                  {formatCurrency(o.total)}
                  <span
                    className={
                      o.remaining > 0
                        ? "block text-[11px] font-medium text-rose-600 dark:text-rose-400"
                        : "block text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                    }
                  >
                    {o.remaining === 0
                      ? "tahsil edildi"
                      : o.remaining < o.total
                        ? `kalan ${formatCurrency(o.remaining)}`
                        : "ödenmedi"}
                  </span>
                </span>
              )}
            />
          </CardContent>
        </Card>
      </div>
      <p className="text-xs text-muted-foreground">
        Yalnız kendi siparişlerimiz; tarih, siparişin alındığı gündür. Adresin pini önceden kayıtlıysa ya da
        sonradan pinlendiyse sipariş listeye girmez. Kurumsal fişler açık hesap listesinde yoktur.
      </p>
    </div>
  );
}

function Rows<T extends FollowUpOrder>({
  orders,
  empty,
  withDate,
  right,
}: {
  orders: T[] | undefined;
  empty: string;
  withDate: boolean;
  right?: (o: T) => React.ReactNode;
}) {
  if (!orders) {
    return (
      <div className="space-y-2">
        {[...Array(4)].map((_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );
  }
  if (orders.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="max-h-128 divide-y overflow-y-auto">
      {orders.map((o) => (
        <li key={o.id}>
          <Link
            href={`/orders/${o.id}`}
            className="flex items-center justify-between gap-3 rounded py-2 transition-colors hover:bg-muted/40"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{o.address}</span>
              <span className="block truncate text-[11px] text-muted-foreground">
                #{o.orderNumber} · {when(o.createdAt, withDate)} · {o.courier ?? "Kurye adı yok"} · {o.customerName}
              </span>
            </span>
            {right?.(o)}
          </Link>
        </li>
      ))}
    </ul>
  );
}
