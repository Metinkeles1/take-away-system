"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { AdSettings } from "@/lib/ads/types";

type Key = keyof AdSettings;

export function SettingsDialog({
  settings,
  canManage,
  maxDailyBudget,
  onClose,
  onSave,
}: {
  settings: AdSettings;
  canManage: boolean;
  maxDailyBudget: number;
  onClose: () => void;
  onSave: (s: AdSettings) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Record<Key, string>>({
    monthlyCap: settings.monthlyCap ? String(settings.monthlyCap) : "",
    maxCallCost: settings.maxCallCost ? String(settings.maxCallCost) : "",
    openHour: String(settings.openHour),
    closeHour: String(settings.closeHour),
  });
  const [busy, setBusy] = useState(false);

  const field = (key: Key, label: string, help?: string, placeholder?: string) => (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      <Input
        value={draft[key]}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value.replace(/\D/g, "") }))}
        inputMode="numeric"
        placeholder={placeholder}
      />
      {help && <span className="text-xs text-muted-foreground">{help}</span>}
    </label>
  );
  const hoursOk =
    draft.openHour !== "" && draft.closeHour !== "" && Number(draft.openHour) <= 23 && Number(draft.closeHour) <= 24;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reklam ayarları</DialogTitle>
          <DialogDescription>Boş bırakılan sınır uygulanmaz.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            await onSave({
              monthlyCap: Number(draft.monthlyCap),
              maxCallCost: Number(draft.maxCallCost),
              openHour: Number(draft.openHour),
              closeHour: Number(draft.closeHour),
            });
            setBusy(false);
          }}
        >
          {field(
            "monthlyCap",
            "Bir ayda en fazla (₺)",
            canManage
              ? "Dolunca reklam kendiliğinden durur, kendiliğinden açılmaz. Köprü saatte bir baktığı için sınır biraz aşılabilir."
              : "Şu an yalnız uyarı verir; durdurma için köprüde yönetim açık olmalı.",
            "örn. 4000",
          )}
          {field("maxCallCost", "Bir aramaya en fazla (₺)", "Ortalama bunu geçerse uyarı çıkar.", "örn. 80")}
          <div className="grid grid-cols-2 gap-3">
            {field("openHour", "Açılış saati")}
            {field("closeHour", "Kapanış saati", "Gece 12 için 24")}
          </div>
          {maxDailyBudget > 0 && (
            <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
              Güvenlik: günlük bütçe panelden ₺{maxDailyBudget} üstüne çıkarılamaz. Bu sınır yalnız Google
              Ads&apos;teki köprü script&apos;inden değişir.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Vazgeç
            </Button>
            <Button type="submit" disabled={busy || !hoursOk}>
              Kaydet
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
