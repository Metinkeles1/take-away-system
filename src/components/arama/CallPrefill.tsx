"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { getIncomingCall, markCallHandled } from "./api";
import { openFor, takePendingFill, toFill } from "./fillOrder";

// Yeni sipariş ekranı açılınca arayan müşteriyi forma yazar. İki kaynak:
// paneldeki karttan gelen arayan ya da telefondaki bildirimin
// açtığı /orders/new?arama=<id> adresi. İkisi de yoksa hiçbir şey yapmaz.
export default function CallPrefill() {
  useEffect(() => {
    const fill = takePendingFill();
    if (fill) {
      openFor(fill);
      return;
    }
    const id = new URLSearchParams(window.location.search).get("arama");
    if (!id) return;
    let alive = true;
    void getIncomingCall(id).then((res) => {
      if (!alive) return;
      if (!res) {
        toast.error("Arayan bilgisi alınamadı, numarayı elle girin");
        return;
      }
      // Sayfa yenilenirse ya da sipariş bitince aynı müşteri tekrar dolmasın.
      window.history.replaceState(null, "", window.location.pathname);
      if (!res.call) {
        toast.error("Arama kaydı bulunamadı");
        return;
      }
      openFor(toFill(res.call));
      void markCallHandled(id);
    });
    return () => {
      alive = false;
    };
  }, []);

  return null;
}
