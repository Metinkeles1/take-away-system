"use client";

import { isOrdersLive, subscribeOrders } from "./client";

// Açık ekranların ortak yenileme düzeni. Dükkânda ekranlar gün boyu açık
// durduğundan her gereksiz istek Vercel'in işlemci kotasından yer.
//   - Pusher olayı → yenile (art arda gelen olaylar tek yenilemede toplanır)
//   - Yedek yoklama: Pusher bağlıyken seyrek (liveMs), kopukken sık (fallbackMs)
//   - Yenileme başarısızsa (run false döner) seyrek süre beklenmez, fallbackMs'de denenir
//   - Sekme gizliyken durur, görünür olunca hemen yenilenir. `whenHidden: "run"`
//     olan ekranlar gizliyken de sürer (panelin yeni sipariş sesi buna bağlı).
const BURST_MS = 600;
const RESUME_THROTTLE_MS = 3_000;
// Sıra geldi mi diye bakma sıklığı (istek atmaz).
const CHECK_MS = 10_000;
// Zamanlayıcı birkaç ms erken tetiklenirse bir tur boşa atlanmasın.
const SLACK_MS = 1_000;

export interface LiveRefreshOptions {
  run: () => unknown; // false (ya da false'a çözülen söz) = başarısız
  liveMs?: number; // verilmezse yedek yoklama yok
  fallbackMs?: number;
  whenHidden?: "pause" | "run";
  onEvents?: boolean; // Pusher olayında da yenile (varsayılan evet)
}

// İlk yüklemeyi de yapar. Dönüş fonksiyonu cleanup içindir.
export function startLiveRefresh({
  run,
  liveMs,
  fallbackMs = liveMs,
  whenHidden = "pause",
  onEvents = true,
}: LiveRefreshOptions): () => void {
  let last = 0;
  let missed = false; // görünür olunca bekletmeden yenile
  let failed = false;
  let stopped = false;
  let burst: ReturnType<typeof setTimeout> | null = null;

  const paused = () => document.hidden && whenHidden === "pause";

  const go = () => {
    last = Date.now();
    missed = document.hidden; // gizliyken çekilen veri eksik olabilir (panel parası)
    Promise.resolve()
      .then(run)
      .then(
        (ok) => void (failed = ok === false),
        () => void (failed = true),
      );
  };

  const onEvent = () => {
    if (paused()) {
      missed = true;
      return;
    }
    if (burst) return;
    burst = setTimeout(() => {
      burst = null;
      if (stopped) return;
      if (paused()) missed = true;
      else go();
    }, BURST_MS);
  };

  const onResume = () => {
    if (document.hidden) return;
    if (missed || Date.now() - last >= RESUME_THROTTLE_MS) go();
  };

  const tick = () => {
    if (paused()) return;
    const wait = isOrdersLive() && !failed ? liveMs! : fallbackMs!;
    if (Date.now() - last >= wait - SLACK_MS) go();
  };

  go();
  const timer = liveMs && fallbackMs ? setInterval(tick, CHECK_MS) : null;
  const unsubscribe = onEvents ? subscribeOrders(onEvent) : null;
  window.addEventListener("focus", onResume);
  document.addEventListener("visibilitychange", onResume);

  return () => {
    stopped = true;
    if (timer) clearInterval(timer);
    if (burst) clearTimeout(burst);
    unsubscribe?.();
    window.removeEventListener("focus", onResume);
    document.removeEventListener("visibilitychange", onResume);
  };
}
