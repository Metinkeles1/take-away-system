"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { getPrintAgentStatus, type PrintAgentStatus } from "@/actions/printAgent";

type Res = { ok: boolean; error?: string };
export type RunPrintAgentAction = (key: string, fn: () => Promise<Res>, okText: string) => Promise<void>;

// Kasa yazıcı programının durumu + ayar değiştirme. Yazıcı ve Trendyol otomatik
// kabul kartları ortak kullanır; 15 sn'de bir sessizce yenilenir.
export function usePrintAgent() {
  const [status, setStatus] = useState<PrintAgentStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      setStatus(await getPrintAgentStatus());
    } catch (err) {
      console.warn("[print agent status]", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(true), 15_000);
    return () => clearInterval(t);
  }, [load]);

  const run: RunPrintAgentAction = useCallback(
    async (key, fn, okText) => {
      setBusy(key);
      const res = await fn().catch((): Res => ({ ok: false }));
      setBusy(null);
      if (res.ok) toast.success(okText);
      else toast.error(res.error ?? "İşlem başarısız");
      void load(true);
    },
    [load],
  );

  const online = status?.devices.filter((d) => d.online && !d.uninstallPending).length ?? 0;

  return { status, setStatus, loading, busy, load, run, online };
}
