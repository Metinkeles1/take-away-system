"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, PhoneIncoming, RefreshCw, Smartphone, Trash2 } from "lucide-react";
import { Switch } from "@/components/settings/TrendyolPrintAgentCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatPhone, phoneKey } from "@/lib/utils";
import {
  createAramaPairCode,
  getAramaSettings,
  removeAramaDevice,
  setAramaEnabled,
} from "@/lib/arama/actions";
import { SETTINGS_EVENT, type AramaSettings } from "@/lib/arama/types";

const when = (iso: string) =>
  new Date(iso).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// Ayarlar › Arama Yakalayıcı: aç/kapa, telefon bağlama, son aramalar.
export function AramaSettingsCard() {
  const [data, setData] = useState<AramaSettings | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    () =>
      getAramaSettings()
        .then(setData)
        .catch((err) => console.warn("[arama ayar]", err)),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (key: string, work: () => Promise<void>) => {
    setBusy(key);
    try {
      await work();
      await load();
    } catch {
      toast.error("Yapılamadı, tekrar deneyin");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mb-8">
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-700">
              <PhoneIncoming className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Arama Yakalayıcı</p>
              <p className="text-xs text-muted-foreground">
                Telefon çalınca arayan müşteri ekrana gelir, tek dokunuşla sipariş formuna yazılır.
              </p>
            </div>
            {data ? (
              <Switch
                on={data.enabled}
                busy={busy === "enabled"}
                label="Arama Yakalayıcı"
                onToggle={() =>
                  void run("enabled", async () => {
                    await setAramaEnabled(!data.enabled);
                    setCode(null);
                    window.dispatchEvent(new Event(SETTINGS_EVENT));
                  })
                }
              />
            ) : (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            )}
          </div>

          {data?.enabled && (
            <div className="mt-4 space-y-4 text-sm">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="font-medium">Bağlı telefonlar</p>
                  <Button variant="ghost" size="sm" onClick={() => void run("load", async () => setCode(null))}>
                    <RefreshCw className={"h-4 w-4 " + (busy === "load" ? "animate-spin" : "")} />
                    Yenile
                  </Button>
                </div>
                {data.devices.length === 0 && (
                  <p className="text-muted-foreground">Henüz bağlı telefon yok.</p>
                )}
                <ul className="divide-y">
                  {data.devices.map((d) => (
                    <li key={d.id} className="flex items-center gap-2 py-2">
                      <Smartphone className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{d.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {d.lastSeenAt ? when(d.lastSeenAt) : ""}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`${d.name} bağlantısını kes`}
                        disabled={busy === d.id}
                        onClick={() => void run(d.id, () => removeAramaDevice(d.id))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>

              {code ? (
                <div className="rounded-lg bg-muted px-3 py-3">
                  <p>Telefondaki uygulamaya bu kodu yazın:</p>
                  <p className="my-1 font-mono text-3xl font-bold tracking-widest">{code}</p>
                  <p className="text-xs text-muted-foreground">
                    10 dakika geçerli, bir kez kullanılır. Bağlanınca Yenile’ye basın.
                  </p>
                </div>
              ) : (
                <Button
                  variant="outline"
                  disabled={busy === "code"}
                  onClick={() => void run("code", async () => setCode(await createAramaPairCode()))}
                >
                  <Smartphone className="h-4 w-4" />
                  Telefon bağla
                </Button>
              )}

              {data.recent.length > 0 && (
                <div>
                  <p className="mb-1 font-medium">Son aramalar</p>
                  <ul className="divide-y">
                    {data.recent.map((c) => (
                      <li key={c.id} className="flex justify-between gap-2 py-1.5 tabular-nums">
                        <span>
                          {formatPhone(phoneKey(c.phone))}
                          {c.test && " (deneme)"}
                        </span>
                        <span className="text-xs text-muted-foreground">{when(c.at)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-muted-foreground">Kayıtlar 30 gün sonra silinir.</p>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
