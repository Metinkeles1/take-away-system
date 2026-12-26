import { MapPin, Wallet } from "lucide-react";
import { formatCurrencyShort } from "@/lib/utils";
import type { IncomingCall } from "@/lib/arama/types";

export function calledAgo(iso: string, now: number): string {
  const min = Math.floor((now - Date.parse(iso)) / 60_000);
  if (min < 1) return "Şimdi arıyor";
  return min < 60 ? `${min} dk önce aradı` : `${Math.floor(min / 60)} saat önce aradı`;
}

function orderedAgo(iso: string, now: number): string {
  const hours = Math.floor((now - Date.parse(iso)) / 3_600_000);
  if (hours < 1) return "az önce";
  return hours < 24 ? `${hours} saat önce` : `${Math.floor(hours / 24)} gün önce`;
}

/** Adres, son sipariş, açık hesap: büyük kart ve açılan şerit ortak kullanır. */
export function CallerDetails({ call, now }: { call: IncomingCall; now: number }) {
  const { caller } = call;
  const address = [caller.address, caller.addressDetail].filter(Boolean).join(" · ");
  return (
    <div className="space-y-1 text-sm">
      <p className="flex items-start gap-1.5">
        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 wrap-break-word">
          {address || (caller.known ? "Kayıtlı adresi yok" : "Yeni müşteri, kayıtlı adres yok")}
        </span>
      </p>
      {caller.lastOrder && (
        <p className="line-clamp-2 text-muted-foreground">
          Son sipariş ({orderedAgo(caller.lastOrder.at, now)}): {caller.lastOrder.summary}
        </p>
      )}
      {caller.openAccountTotal > 0 && (
        <p className="flex items-center gap-1.5 font-medium text-red-700">
          <Wallet className="h-4 w-4 shrink-0" />
          Açık hesap: {formatCurrencyShort(caller.openAccountTotal)}
        </p>
      )}
    </div>
  );
}
