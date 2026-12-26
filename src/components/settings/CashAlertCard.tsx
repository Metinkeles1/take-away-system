"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { getCashAlertSettings, setCashAlertSettings } from "@/actions/courierCash";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SettingsCard } from "./ui";

// Kuryedeki nakit uyarısı — Komuta "Kuryelerdeki para" kartı ve kurye ekranı
// bu eşiklere göre kırmızıya döner.
export function CashAlertCard() {
  const [amount, setAmount] = useState("");
  const [minutes, setMinutes] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void getCashAlertSettings()
      .then((s) => {
        setAmount(String(s.amount));
        setMinutes(String(s.minutes));
      })
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    const res = await setCashAlertSettings({ amount: Number(amount), minutes: Number(minutes) });
    setSaving(false);
    if (res.ok) toast.success("Nakit uyarısı kaydedildi");
    else toast.error(res.error ?? "Kaydedilemedi");
  };

  return (
    <SettingsCard
      title="Kuryedeki nakit uyarısı"
      description="Kuryedeki nakit bu tutarı geçince ya da bu süreden uzun bekleyince uyarı çıkar."
    >
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="min-w-0 flex-1 space-y-1 sm:max-w-32">
          <Label htmlFor="cash-alert-amount">Tutar (TL)</Label>
          <Input
            id="cash-alert-amount"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
            maxLength={6}
            disabled={loading}
            className="font-mono"
          />
        </div>
        <div className="min-w-0 flex-1 space-y-1 sm:max-w-32">
          <Label htmlFor="cash-alert-minutes">Süre (dk)</Label>
          <Input
            id="cash-alert-minutes"
            inputMode="numeric"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value.replace(/[^\d]/g, ""))}
            maxLength={4}
            disabled={loading}
            className="font-mono"
          />
        </div>
        <Button type="submit" disabled={saving || loading}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Kaydet
        </Button>
      </form>
    </SettingsCard>
  );
}
