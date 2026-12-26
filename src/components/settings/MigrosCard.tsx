"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, Loader2, PlugZap } from "lucide-react";
import { toast } from "sonner";

import {
  getMigrosStatus,
  setMigrosAutoAccept,
  testMigrosConnection,
  type MigrosStatus,
} from "@/actions/migrosCourier";
import { Button } from "@/components/ui/button";
import { Details, SettingsCard, SettingsRow, StatusLine, Switch } from "./ui";

const HOOKS = [
  { path: "/api/migros/webhook/order-created", label: "Sipariş oluştu" },
  { path: "/api/migros/webhook/order-cancelled", label: "Sipariş iptal edildi" },
  { path: "/api/migros/webhook/delivery-status", label: "Kurye durumu değişti" },
];

// Migros Yemek bağlantısı: Migros'a iletilecek webhook adresleri, bağlantı
// testi ve otomatik kabul. Anahtarlar .env'de (MIGROS_*), burada gösterilmez.
export function MigrosCard() {
  const [status, setStatus] = useState<MigrosStatus | null>(null);
  const [origin, setOrigin] = useState("");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await getMigrosStatus());
    } catch {
      toast.error("Migros durumu alınamadı");
    }
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    void load();
  }, [load]);

  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success("Kopyalandı"),
      () => toast.error("Kopyalanamadı"),
    );

  const test = async () => {
    setTesting(true);
    try {
      const res = await testMigrosConnection();
      if (res.ok) toast.success(`Migros bağlantısı çalışıyor${res.storeName ? ` · ${res.storeName}` : ""}`);
      else toast.error(res.error ?? "Bağlanılamadı");
    } finally {
      setTesting(false);
    }
  };

  const toggleAuto = async (on: boolean) => {
    setSaving(true);
    const res = await setMigrosAutoAccept(on);
    setSaving(false);
    if (res.ok) setStatus((s) => (s ? { ...s, autoAccept: on } : s));
    else toast.error(res.error ?? "Kaydedilemedi");
  };

  return (
    <SettingsCard
      title="Migros Yemek bağlantısı"
      description="Siparişler Migros'tan anında gelir; kabul, yola çıktı ve teslim Migros'a kendiliğinden bildirilir."
    >
      <div className="space-y-2">
        <StatusLine tone={status?.webhookReady ? "ok" : "idle"} onRefresh={() => void load()}>
          {!status
            ? "Kontrol ediliyor…"
            : status.webhookReady
              ? "Sipariş alma hazır"
              : "Sipariş alma hazır değil: webhook kullanıcı/şifresi tanımlı değil (MIGROS_WEBHOOK_USER / MIGROS_WEBHOOK_PASSWORD)"}
        </StatusLine>
        {status && (
          <StatusLine tone={status.apiReady ? "ok" : "idle"}>
            {status.apiReady
              ? `Migros'a bildirim hazır · ${status.baseUrl?.includes("test.") ? "TEST ortamı" : "canlı"}`
              : "Migros'a bildirim hazır değil: anahtarlar tanımlı değil (MIGROS_SECRET_KEY / MIGROS_API_KEY)"}
          </StatusLine>
        )}
      </div>

      <SettingsRow
        title="Otomatik kabul"
        description="Kapalıyken panelde “Kabul et” butonu çıkar. Migros 10 dk içinde kabul edilmeyen siparişi iptal eder."
        action={
          <Switch
            on={status?.autoAccept ?? false}
            busy={!status || saving || !status.apiReady}
            label="Migros otomatik kabul"
            onToggle={() => status && void toggleAuto(!status.autoAccept)}
          />
        }
      />

      <Button variant="outline" onClick={() => void test()} disabled={testing || !status?.apiReady}>
        {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
        Bağlantıyı test et
      </Button>

      <Details title="Migros'a iletilecek adresler">
        <p className="text-xs text-muted-foreground">Webhook adresleri, Basic Auth ile çalışır.</p>
        <ul className="space-y-1">
          {HOOKS.map((h) => (
            <li key={h.path} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs">
              <span className="w-32 shrink-0 text-muted-foreground">{h.label}</span>
              <code className="min-w-0 flex-1 truncate">{origin + h.path}</code>
              <button
                type="button"
                onClick={() => void copy(origin + h.path)}
                className="-m-1 p-1 text-muted-foreground hover:text-foreground"
                aria-label={`${h.label} adresini kopyala`}
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </Details>
    </SettingsCard>
  );
}
