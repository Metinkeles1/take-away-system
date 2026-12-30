"use client";

import { useCallback, useEffect, useState } from "react";
import type { PrintAlert } from "@/actions/printAlerts";
import type { YsAlert } from "@/lib/yemeksepeti/heartbeat";
import { startLiveRefresh } from "@/lib/pusher/liveRefresh";
import PrintAlertBar from "./PrintAlertBar";
import YemeksepetiAlertBar from "./YemeksepetiAlertBar";

// Uyarılar olay gelmeden de çıkabilir (kasa bilgisayarı ya da eklenti susunca
// kimse haber vermez) → Pusher bağlı olsa da dakikada bir sorulur.
const REFRESH_MS = 60_000;

type Alerts = { print: PrintAlert[]; yemeksepeti: YsAlert | null };

export default function AlertBars() {
  const [alerts, setAlerts] = useState<Alerts>({ print: [], yemeksepeti: null });

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/panel/alerts", { cache: "no-store" });
      if (!res.ok) return false;
      setAlerts((await res.json()) as Alerts);
      return true;
    } catch {
      return false; // eski uyarılar ekranda kalır
    }
  }, []);

  useEffect(() => startLiveRefresh({ run: load, liveMs: REFRESH_MS }), [load]);

  return (
    <>
      <YemeksepetiAlertBar alert={alerts.yemeksepeti} />
      <PrintAlertBar alerts={alerts.print} reload={load} />
    </>
  );
}
