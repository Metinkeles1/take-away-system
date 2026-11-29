"use client";

import { useState } from "react";
import { Check, ChefHat, Loader2, X } from "lucide-react";
import { toast } from "sonner";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  acceptMigrosOrder,
  getMigrosCancelReasons,
  markMigrosPrepared,
  rejectMigrosOrder,
} from "@/actions/migrosCourier";
import { cn } from "@/lib/utils";
import type { Order } from "@/types";

type Reason = { reasonId: number; reason: string };

const btn =
  "inline-flex h-10 items-center gap-1 rounded-md px-3 text-sm font-semibold lg:h-7 lg:px-2 lg:text-xs transition-colors disabled:opacity-50";

// Migros siparişine özel butonlar (panel kartı):
//  - Onay bekliyor → "Reddet" (sebep seçilir) + "Kabul et". Migros 10 dk içinde
//    onaylanmayan siparişi kendisi iptal eder.
//  - Migros kuryesi götürüyor → "Hazırlandı" (kurye gelsin diye Migros'a bildirir).
export function MigrosActions({ order, no, onChanged }: { order: Order; no: string | number; onChanged: () => void }) {
  const [busy, setBusy] = useState<"accept" | "reject" | "prepared" | null>(null);
  const [reasons, setReasons] = useState<Reason[] | null>(null);
  const [open, setOpen] = useState(false);
  const ref = order.externalRef!;

  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) => {
    setBusy(kind);
    try {
      const res = await fn();
      if (res.ok) toast.success(ok);
      else toast.error(res.error ?? "İşlem yapılamadı");
      onChanged();
    } catch {
      toast.error("İşlem yapılamadı");
    } finally {
      setBusy(null);
    }
  };

  const openReasons = async (v: boolean) => {
    setOpen(v);
    if (!v || reasons) return;
    const res = await getMigrosCancelReasons();
    if (res.ok) setReasons(res.reasons ?? []);
    else {
      toast.error(res.error ?? "İptal sebepleri alınamadı");
      setOpen(false);
    }
  };

  if (order.status === "pending") {
    return (
      <>
        <Popover open={open} onOpenChange={(v) => void openReasons(v)}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={!!busy}
              className={cn(btn, "bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-400")}
            >
              {busy === "reject" ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
              Reddet
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="max-h-72 w-64 overflow-y-auto p-1">
            {!reasons && (
              <p className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin" /> Sebepler yükleniyor
              </p>
            )}
            {reasons?.map((r) => (
              <button
                key={r.reasonId}
                type="button"
                onClick={() => {
                  setOpen(false);
                  void run("reject", () => rejectMigrosOrder(ref, r.reasonId), `#${no} reddedildi`);
                }}
                className="flex w-full rounded-sm px-2 py-2.5 text-left text-sm hover:bg-muted lg:py-1.5"
              >
                {r.reason}
              </button>
            ))}
          </PopoverContent>
        </Popover>
        <button
          type="button"
          disabled={!!busy}
          onClick={() => void run("accept", () => acceptMigrosOrder(ref), `#${no} kabul edildi`)}
          className={cn(btn, "bg-emerald-600 text-white hover:bg-emerald-700")}
        >
          {busy === "accept" ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
          Kabul et
        </button>
      </>
    );
  }

  if (order.platformDelivery && order.status === "preparing") {
    return (
      <button
        type="button"
        disabled={!!busy}
        onClick={() => void run("prepared", () => markMigrosPrepared(ref), `#${no} hazırlandı bildirildi`)}
        className={cn(btn, "bg-amber-500/10 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300")}
        title="Migros kuryesine siparişin hazır olduğunu bildirir"
      >
        {busy === "prepared" ? <Loader2 className="size-3.5 animate-spin" /> : <ChefHat className="size-3.5" />}
        Hazırlandı
      </button>
    );
  }
  return null;
}
