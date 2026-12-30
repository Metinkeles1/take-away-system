"use client";

import { useEffect } from "react";
import { useOrderStore } from "@/store/orderStore";
import { startLiveRefresh } from "@/lib/pusher/liveRefresh";

// Yedek yenileme: Pusher bağlıyken seyrek, kopukken sık.
const REFRESH_MS = 2 * 60_000;
const FALLBACK_MS = 20_000;

// Siparişler listesini canlı tutar: ilk yükleme + Pusher (anlık) + polling yedeği
// + sekme focus. Asıl mekanizma Pusher; polling yalnızca Pusher env yoksa ya da
// bir mesaj kaçarsa nihai tutarlılık içindir. Sekme gizliyken boşa istek atmaz.
//
// onReady: ilk yükleme bitince çağrılır (bootstrap skeleton'ı kapatmak için).
// Store action'ları (loadOrders) sabit referanslı olduğundan efekt yalnızca
// mount'ta bir kez kurulur; getState() ile her zaman güncel action'a erişilir.
export function useOrdersSync(onReady?: () => void) {
  useEffect(() => {
    let first = true;
    return startLiveRefresh({
      run: () => {
        const { loadOrders } = useOrderStore.getState();
        if (!first) return loadOrders({ silent: true });
        first = false;
        return loadOrders().finally(() => onReady?.());
      },
      liveMs: REFRESH_MS,
      fallbackMs: FALLBACK_MS,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
