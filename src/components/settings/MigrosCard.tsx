"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, Loader2, PlugZap, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import {
  getMigrosStatus,
  setMigrosAutoAccept,
  testMigrosConnection,
  type MigrosStatus,
} from "@/actions/migrosCourier";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";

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

  const dot = (ok?: boolean) => `h-2 w-2 shrink-0 rounded-full ${ok ? "bg-emerald-500" : "bg-muted-foreground/40"}`;

  return (
    <section className="mb-8">
      <Card>
        <CardContent className="p-4">
          <div className="mb-3 flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700">
              <PlugZap className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Migros Yemek</p>
              <p className="text-xs text-muted-foreground">
                Siparişler Migros&apos;tan anında gelir; kabul, yola çıktı ve teslim Migros&apos;a otomatik bildirilir.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void load()}
              className="text-muted-foreground hover:text-foreground"
              aria-label="Durumu yenile"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mb-3 space-y-1.5 rounded-lg bg-muted px-3 py-2 text-xs">
            <p className="flex items-center gap-2">
              <span className={dot(status?.webhookReady)} />
              {status?.webhookReady
                ? "Sipariş alma hazır (webhook şifresi tanımlı)"
                : "Webhook kullanıcı/şifresi tanımlı değil (MIGROS_WEBHOOK_USER / MIGROS_WEBHOOK_PASSWORD)"}
            </p>
            <p className="flex items-center gap-2">
              <span className={dot(status?.apiReady)} />
              {status?.apiReady
                ? `Migros'a yazma hazır · ${status.baseUrl?.includes("test.") ? "TEST ortamı" : "canlı"}`
                : "Anahtarlar tanımlı değil (MIGROS_SECRET_KEY / MIGROS_API_KEY) — kabul/teslim Migros'a gitmez"}
            </p>
          </div>

          <p className="mb-1.5 text-xs font-medium">Migros&apos;a iletilecek webhook adresleri (Basic Auth)</p>
          <ul className="mb-3 space-y-1">
            {HOOKS.map((h) => (
              <li key={h.path} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs">
                <span className="w-32 shrink-0 text-muted-foreground">{h.label}</span>
                <code className="min-w-0 flex-1 truncate">{origin + h.path}</code>
                <button
                  type="button"
                  onClick={() => void copy(origin + h.path)}
                  className="text-muted-foreground hover:text-foreground"
                  aria-label="Kopyala"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>

          <label className="mb-3 flex cursor-pointer items-start gap-2 text-sm">
            <Checkbox
              checked={status?.autoAccept ?? false}
              disabled={!status || saving || !status.apiReady}
              onCheckedChange={(v) => void toggleAuto(v === true)}
              className="mt-0.5"
            />
            <span>
              Siparişleri otomatik kabul et
              <span className="block text-xs text-muted-foreground">
                Kapalıysa panelde &quot;Kabul et&quot; butonu çıkar. Migros 10 dk içinde kabul edilmeyen siparişi iptal eder.
              </span>
            </span>
          </label>

          <Button variant="outline" className="w-full" onClick={() => void test()} disabled={testing || !status?.apiReady}>
            {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
            Bağlantıyı test et
          </Button>
        </CardContent>
      </Card>
    </section>
  );
}
