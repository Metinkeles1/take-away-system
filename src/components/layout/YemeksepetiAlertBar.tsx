"use client";

import { useCallback, useEffect, useState } from "react";
import { Unplug, X } from "lucide-react";

import { getYemeksepetiAlert } from "@/actions/yemeksepeti";
import type { YsAlert } from "@/lib/yemeksepeti/heartbeat";

// Kasadaki Yemeksepeti eklentisi susunca her sayfanın üstünde kırmızı uyarı.
// "Kapat" 3 saat susturur (dükkan kapalıyken rahatsız etmesin).
const REFRESH_MS = 60_000;
const MUTE_MS = 3 * 60 * 60_000;
const MUTE_KEY = "ysAlertMutedUntil";

const muted = () => {
  try {
    return Number(localStorage.getItem(MUTE_KEY)) > Date.now();
  } catch {
    return false;
  }
};

export default function YemeksepetiAlertBar() {
  const [alert, setAlert] = useState<YsAlert | null>(null);

  const load = useCallback(() => {
    void getYemeksepetiAlert()
      .then((a) => setAlert(muted() ? null : a))
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const poll = setInterval(() => {
      if (!document.hidden) load();
    }, REFRESH_MS);
    window.addEventListener("focus", load);
    return () => {
      clearInterval(poll);
      window.removeEventListener("focus", load);
    };
  }, [load]);

  if (!alert) return null;

  const since = new Date(alert.since).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

  return (
    <div role="alert" className="flex shrink-0 items-start gap-3 border-b border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
      <Unplug className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
      <p className="min-w-0 flex-1">
        <span className="font-semibold">Yemeksepeti siparişleri gelmiyor</span>{" "}
        <span className="text-red-700">
          {alert.kind === "offline"
            ? `Kasadaki eklentiden haber yok (son sinyal ${since}). Bilgisayar ve Yemeksepeti sekmesi açık mı, bakın.`
            : `Sipariş listesi alınamıyor (son liste ${since}). Kasada Yemeksepeti oturumu kapanmış olabilir.`}
        </span>
      </p>
      <button
        type="button"
        onClick={() => {
          try {
            localStorage.setItem(MUTE_KEY, String(Date.now() + MUTE_MS));
          } catch {
            /* yoksay */
          }
          setAlert(null);
        }}
        aria-label="Uyarıyı kapat"
        title="3 saat gösterme"
        className="flex items-center rounded-md px-1.5 py-0.5 hover:bg-red-100"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
