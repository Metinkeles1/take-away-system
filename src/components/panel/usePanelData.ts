"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PanelSummary } from "@/actions/panel";
import type { CourierCashState } from "@/actions/courierCash";
import { startLiveRefresh } from "@/lib/pusher/liveRefresh";
import type { Order } from "@/types";

// Panelin veri kaynağı: canlı liste (siparişler + kuryedeki para) ve özet
// (adetler, saatlik, teslim hızı). İkisi de Pusher olayında tazelenir; olay
// kaçarsa diye liste 2 dk'da, özet 5 dk'da bir yeniden çekilir (Pusher kopuksa
// 30 / 60 sn). Sekme gizliyken yalnız liste sürer: yeni sipariş sesi ona bağlı.
// Okumaların hepsi GET: server action'lar sırayla çalıştığından birbirini
// bekletiyordu.
const BOARD_MS = 2 * 60_000;
const BOARD_FALLBACK_MS = 30_000;
const SUMMARY_MS = 5 * 60_000;
const SUMMARY_FALLBACK_MS = 60_000;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(String(res.status));
  return res.json() as Promise<T>;
}

export interface PanelBoard {
  orders: Order[];
  trendyolOrders: Order[];
  yemeksepetiOrders?: Order[];
  migrosOrders?: Order[];
  multiCourierMode: boolean;
}

export function usePanelData() {
  const [board, setBoard] = useState<PanelBoard | null>(null);
  const [summary, setSummary] = useState<PanelSummary | null>(null);
  const [cash, setCash] = useState<CourierCashState | null>(null);
  const [live, setLive] = useState(true);
  const summaryBusy = useRef(false);
  // Para iki ayrı istekten gelir; geç dönen eski yanıt yenisini ezmesin
  // (yoksa teslim alınan sipariş listede geri belirir).
  const cashSeq = useRef({ sent: 0, shown: 0 });
  const showCash = useCallback((seq: number, next: CourierCashState) => {
    if (seq < cashSeq.current.shown) return;
    cashSeq.current.shown = seq;
    setCash(next);
  }, []);

  // Liste ve kuryedeki para birbirinden bağımsız çekilir: biri başarısız olsa
  // da diğeri güncellenir. "Bağlantı yok" yalnız liste gelmezse gösterilir.
  const loadBoard = useCallback(async () => {
    const seq = ++cashSeq.current.sent;
    const [board, cashState] = await Promise.allSettled([
      getJson<PanelBoard>("/api/courier/board"),
      // Gizli sekmede para okunmaz; görünür olunca hemen tazelenir.
      document.hidden ? Promise.reject() : getJson<CourierCashState>("/api/courier/cash"),
    ]);
    if (board.status === "fulfilled") setBoard(board.value);
    if (cashState.status === "fulfilled") showCash(seq, cashState.value);
    setLive(board.status === "fulfilled"); // gelmezse son veri ekranda kalır
    return board.status === "fulfilled";
  }, [showCash]);

  const loadSummary = useCallback(async () => {
    if (summaryBusy.current) return true;
    summaryBusy.current = true;
    const seq = ++cashSeq.current.sent;
    try {
      const s = await getJson<PanelSummary>("/api/panel/summary");
      setSummary(s);
      showCash(seq, s.cash);
      return true;
    } catch {
      return false; // özet gelmezse kartlar eski değerde kalır
    } finally {
      summaryBusy.current = false;
    }
  }, [showCash]);

  const refresh = useCallback(async () => {
    await Promise.all([loadBoard(), loadSummary()]);
  }, [loadBoard, loadSummary]);

  useEffect(() => {
    const stopBoard = startLiveRefresh({
      run: loadBoard,
      liveMs: BOARD_MS,
      fallbackMs: BOARD_FALLBACK_MS,
      whenHidden: "run",
    });
    const stopSummary = startLiveRefresh({
      run: loadSummary,
      liveMs: SUMMARY_MS,
      fallbackMs: SUMMARY_FALLBACK_MS,
    });
    return () => {
      stopBoard();
      stopSummary();
    };
  }, [loadBoard, loadSummary]);

  return { board, summary, cash, live, loadBoard, loadSummary, refresh, setBoard };
}

// Süre sayaçları için ortak "şimdi" — 30 sn'de bir tıklar. Sunucuda 0 döner:
// sunucu UTC'de çalışır, saat/tarih orada çizilirse tarayıcıdaki (İstanbul)
// çıktıyla uyuşmaz. Zamana bağlı her şey yalnız tarayıcıda (now > 0) çizilir.
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    queueMicrotask(tick);
    const t = setInterval(tick, intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
