"use client";

import { AlertTriangle, CheckCircle2, Loader2, LocateFixed, MapPin, Send } from "lucide-react";

// Teslimden hemen sonra çıkan uyarı: sipariş teslim edildi ama adresin pini yok.
// Dışına dokununca KAPANMAZ — kurye ya pinler ya da bilerek "Pinlemeden geç" der.
// WhatsApp mesajı pencere kapanırken açılır.
export function PinReminderSheet({
  address,
  saved,
  pinning,
  error,
  onPin,
  onPickOnMap,
  onClose,
}: {
  address: string;
  saved: boolean;
  pinning: boolean;
  error?: string;
  onPin: () => void;
  onPickOnMap: () => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pin-reminder-title"
        className="w-full max-w-md rounded-t-3xl bg-white p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] shadow-2xl"
      >
        <div className="flex items-start gap-3">
          {saved ? (
            <CheckCircle2 className="h-9 w-9 shrink-0 text-emerald-600" />
          ) : (
            <AlertTriangle className="h-9 w-9 shrink-0 text-amber-500" />
          )}
          <div className="min-w-0">
            <h3 id="pin-reminder-title" className="text-lg font-extrabold text-slate-900">
              {saved ? "Konum kaydedildi" : "Siparişi pinleyin!"}
            </h3>
            <p className="mt-0.5 text-sm font-medium text-slate-500 wrap-break-word">
              {saved ? address : `Teslim kaydedildi ama konum pinlenmedi: ${address}`}
            </p>
          </div>
        </div>

        {error && !saved && <p className="mt-3 text-sm font-medium text-amber-700">{error}</p>}

        {saved ? (
          <button
            onClick={onClose}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-4 text-base font-bold text-white transition active:scale-[0.98]"
          >
            <Send className="h-5 w-5" /> WhatsApp&apos;ı aç
          </button>
        ) : (
          <div className="mt-5 space-y-2.5">
            <button
              onClick={onPin}
              disabled={pinning}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-500 py-4 text-base font-bold text-white transition active:scale-[0.98] disabled:opacity-70"
            >
              {pinning ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <LocateFixed className="h-5 w-5" />
              )}
              {pinning ? "Konum alınıyor…" : "Konumu pinle"}
            </button>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={onPickOnMap}
                disabled={pinning}
                className="flex items-center justify-center gap-1.5 rounded-2xl bg-white py-3.5 text-sm font-bold text-slate-700 ring-1 ring-slate-200 transition active:scale-[0.98] disabled:opacity-50"
              >
                <MapPin className="h-4 w-4" /> Haritadan seç
              </button>
              <button
                onClick={onClose}
                disabled={pinning}
                className="rounded-2xl bg-slate-100 py-3.5 text-sm font-semibold text-slate-600 transition active:scale-[0.98] disabled:opacity-50"
              >
                Pinlemeden geç
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
