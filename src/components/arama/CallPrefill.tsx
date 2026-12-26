"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { getIncomingCall, markCallHandled } from "@/lib/arama/actions";
import { fillDraft, takePendingWork, takeRescued, toFill } from "./fillOrder";

// Yeni sipariş ekranı açılınca arayan müşteriyi forma yazar. İki kaynak:
// paneldeki karttan gelen bekleyen iş ya da telefondaki bildirimin
// açtığı /orders/new?arama=<id> adresi. İkisi de yoksa hiçbir şey yapmaz.
export default function CallPrefill() {
  useEffect(() => {
    const work = takePendingWork();
    if (work) {
      toast.success(work());
      return;
    }
    const id = new URLSearchParams(window.location.search).get("arama");
    if (takeRescued(!!id)) toast.info("Yarım kalan sipariş bekleyenlere alındı");
    if (!id) return;
    let alive = true;
    getIncomingCall(id)
      .then((call) => {
        if (!alive) return;
        // Sayfa yenilenirse ya da sipariş bitince aynı müşteri tekrar dolmasın.
        window.history.replaceState(null, "", window.location.pathname);
        if (!call) {
          toast.error("Arama kaydı bulunamadı");
          return;
        }
        toast.success(fillDraft(toFill(call)));
        void markCallHandled(id).catch(() => {});
      })
      .catch(() => {
        if (alive) toast.error("Arayan bilgisi alınamadı, numarayı elle girin");
      });
    return () => {
      alive = false;
    };
  }, []);

  return null;
}
