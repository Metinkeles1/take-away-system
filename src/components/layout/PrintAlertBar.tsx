"use client";

import { useCallback, useEffect, useState } from "react";
import { PrinterX, RotateCw, X } from "lucide-react";
import { toast } from "sonner";
import { subscribeOrders } from "@/lib/pusher/client";
import { dismissPrintAlert, getPrintAlerts, retryPrintAlert, type PrintAlert } from "@/actions/printAlerts";

// Kasa programının basamadığı / hiç almadığı fişler için her sayfanın üstünde
// kırmızı uyarı. Anlık: kasa programı "basamadım" deyince Pusher'la gelir;
// bilgisayar hiç cevap vermiyorsa dakikalık yoklama yakalar.
const REFRESH_MS = 60_000;

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

export default function PrintAlertBar() {
  const [alerts, setAlerts] = useState<PrintAlert[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    void getPrintAlerts().then(setAlerts).catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const poll = setInterval(() => {
      if (!document.hidden) load();
    }, REFRESH_MS);
    window.addEventListener("focus", load);
    const unsubscribe = subscribeOrders(load);
    return () => {
      clearInterval(poll);
      window.removeEventListener("focus", load);
      unsubscribe();
    };
  }, [load]);

  if (alerts.length === 0) return null;

  const act = async (id: string, kind: "retry" | "dismiss") => {
    setBusy(id);
    const r = await (kind === "retry" ? retryPrintAlert(id) : dismissPrintAlert(id)).catch(() => ({ ok: false }));
    setBusy(null);
    if (kind === "retry") {
      if (r.ok) toast.success("Fiş yeniden gönderildi");
      else toast.error("Fiş yeniden gönderilemedi");
    }
    load();
  };

  return (
    <div className="shrink-0 border-b border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
      {alerts.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-0.5">
          <PrinterX className="h-4 w-4 shrink-0 text-red-600" />
          <span className="font-semibold">
            {a.label}
            {a.orderNumber ? ` #${a.orderNumber}` : ""} fişi basılamadı
          </span>
          <span className="text-red-700">
            {time(a.at)} · {a.givenUp ? "denemeler bitti" : "yeniden deneniyor"}
            {a.error ? ` · ${a.error}` : " · kasa bilgisayarı yanıt vermiyor"}
          </span>
          <span className="ml-auto flex gap-2">
            <button
              type="button"
              disabled={busy === a.id}
              onClick={() => act(a.id, "retry")}
              className="flex items-center gap-1 rounded-md border border-red-300 bg-white px-2 py-0.5 font-medium hover:bg-red-100 disabled:opacity-50"
            >
              <RotateCw className="h-3.5 w-3.5" />
              Tekrar dene
            </button>
            <button
              type="button"
              disabled={busy === a.id}
              onClick={() => act(a.id, "dismiss")}
              aria-label="Uyarıyı kapat"
              title="Elle hallettim, kapat"
              className="flex items-center rounded-md px-1.5 py-0.5 hover:bg-red-100 disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}
