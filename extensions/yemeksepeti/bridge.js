// Eklentinin kendi bağlamı. hook.js'ten gelen yakalamaları tarayıcının yerel
// deposuna yazar (chrome.storage.local). Dışarıya hiçbir şey göndermez.
(() => {
  const TAG = "__ys_capture__";
  const MAX_ITEMS = 400;

  let queue = [];
  let timer = null;
  // Sipariş listesinin en son geldiği an (sayfa yeni açıldıysa açılış anı).
  let lastListAt = Date.now();

  function key(c) {
    // Aynı yanıt tekrar tekrar gelirse (panel 10 sn'de bir yeniler) tek tut.
    return `${c.kind}|${c.method}|${String(c.url).split("?")[0]}|${c.body.length}|${c.body.slice(0, 300)}`;
  }

  async function flush() {
    timer = null;
    const batch = queue;
    queue = [];
    if (!batch.length) return;
    // Sunucuya ilet (ayar girilmemişse arka plan betiği sessizce atlar).
    try {
      chrome.runtime.sendMessage({ type: "ys-captures", captures: batch });
    } catch {
      /* eklenti yeniden yüklendiyse bağlantı kopar; sayfa yenilenince düzelir */
    }
    const { captures = [] } = await chrome.storage.local.get("captures");
    const seen = new Set(captures.map(key));
    for (const c of batch) {
      const k = key(c);
      if (seen.has(k)) continue;
      seen.add(k);
      captures.push(c);
    }
    const trimmed = captures.slice(-MAX_ITEMS);
    try {
      await chrome.storage.local.set({ captures: trimmed });
    } catch {
      // Depo doldu → en eski yarıyı at ve tekrar dene.
      await chrome.storage.local.set({ captures: trimmed.slice(-Math.floor(MAX_ITEMS / 2)) });
    }
  }

  window.addEventListener("message", (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d) return;
    // Kasada elle basılan "yola çıktı"nın içeriği → sunucuya kayıt (v0.5).
    if (d.__ys_learn__ === true) {
      sendBg({ type: "ys-learned", entry: { ...d, __ys_learn__: undefined } });
      return;
    }
    // Otomatik "yola çıktı" sonucu → sunucuya rapor (eklenti sürümüyle).
    if (d.__ys_result__ === true) {
      let extVersion;
      try {
        extVersion = chrome.runtime.getManifest().version;
      } catch {
        /* yoksay */
      }
      sendBg({ type: "ys-dispatch-result", result: { ...d.result, extVersion } });
      return;
    }
    // Sayfadan gönderilemeyen "yola çıktı" → arka plandan gönder (v0.6).
    if (d.__ys_bgfetch__ === true && window === window.top) {
      sendBg({ type: "ys-bg-fetch", req: d.req }, (result) => {
        const err = chrome.runtime.lastError;
        window.postMessage(
          { __ys_bgfetch_result__: true, reqId: d.reqId, result: err ? { error: err.message } : result },
          "*",
        );
      });
      return;
    }
    // v0.8: öğrenilen geçmiş/detay sorgusu (yalnız içerik; başlık değerleri yok).
    if (d.__ys_gql_tpl__ === true && (d.kind === "list" || d.kind === "detail") && d.tpl) {
      chrome.storage.local.get("gqlTemplates").then(({ gqlTemplates = {} }) =>
        chrome.storage.local.set({ gqlTemplates: { ...gqlTemplates, [d.kind]: d.tpl } }),
      );
      return;
    }
    // v0.8: sayfadaki hook.js'in sorduğu şeyler (cevap reqId ile döner).
    if (d.__ys_ask__ === true && window === window.top) {
      const reply = (data) => window.postMessage({ __ys_reply__: true, reqId: d.reqId, data }, "*");
      if (d.type === "templates") {
        chrome.storage.local.get("gqlTemplates").then(({ gqlTemplates }) => reply(gqlTemplates || null));
      } else if (d.type === "billing-jobs") {
        sendBg({ type: "ys-billing-jobs" }, (res) => {
          void chrome.runtime.lastError;
          reply(res || null);
        });
      } else if (d.type === "billing-report") {
        let extVersion;
        try {
          extVersion = chrome.runtime.getManifest().version;
        } catch {
          /* yoksay */
        }
        sendBg({ type: "ys-billing-report", report: { ...d.payload, extVersion } });
        reply(true);
      }
      return;
    }
    // v0.8: sayfadan gidemeyen hakediş sorgusu → arka plandan.
    if (d.__ys_bggql__ === true && window === window.top) {
      sendBg({ type: "ys-bg-gql", req: d.req }, (result) => {
        const err = chrome.runtime.lastError;
        window.postMessage(
          { __ys_bggql_result__: true, reqId: d.reqId, result: err ? { error: err.message } : result },
          "*",
        );
      });
      return;
    }
    // v0.9: sekme arka plandayken sipariş listesini arka plan betiği çeker.
    if (d.__ys_bglist__ === true && window === window.top) {
      sendBg({ type: "ys-bg-list", req: d.req }, (result) => {
        const err = chrome.runtime.lastError;
        window.postMessage(
          { __ys_bglist_result__: true, reqId: d.reqId, result: err ? { error: err.message } : result },
          "*",
        );
      });
      return;
    }
    if (d[TAG] !== true) return;
    if (d.kind !== "ws" && d.status === 200 && /deliveries-web/.test(String(d.url))) lastListAt = Date.now();
    queue.push({ kind: d.kind, url: d.url, method: d.method, status: d.status, body: d.body, at: d.at, page: d.page });
    if (!timer) timer = setTimeout(flush, 300);
  });

  function sendBg(msg, cb) {
    try {
      chrome.runtime.sendMessage(msg, cb);
    } catch {
      /* eklenti yeniden yüklendiyse bağlantı kopar; sayfa yenilenince düzelir */
    }
  }

  // ── Otomatik "yola çıktı" (v0.5) ─────────────────────────────────────────
  // Sadece panelin ana sekmesinde (iframe'lerde değil) 20 sn'de bir (yeni
  // sipariş gidince hemen) sunucuya
  // "gönderilecek iş var mı" diye sorar; işi sayfadaki hook.js'e verir — istek
  // panelin kendi oturumuyla oradan gider.
  if (window === window.top && /(^|\.)yemeksepeti\.com$/.test(location.hostname)) {
    // busy = soru sorulduğu an. Cevap hiç gelmezse (arka plan uyudu/eklenti
    // yenilendi) 45 sn sonra kilit kendiliğinden düşer; eskiden sonsuza dek
    // kilitli kalıp sayfa yenilenene kadar hiç iş (kabul) almıyordu.
    let busy = 0;
    let lastPoll = 0;
    let again = false; // soru sürerken "hemen sor" geldi → bitince bir kez daha
    const poll = (force) => {
      if (busy && Date.now() - busy < 45_000) {
        if (force === true) again = true;
        return;
      }
      if (force !== true && Date.now() - lastPoll < 18_000) return;
      busy = lastPoll = Date.now();
      const listAge = Math.round((Date.now() - lastListAt) / 1000);
      sendBg({ type: "ys-dispatch-poll", listAge }, (res) => {
        busy = 0;
        if (again) {
          again = false;
          setTimeout(() => poll(true), 0);
        }
        void chrome.runtime.lastError; // arka plan uyuyorsa sessiz geç
        const jobs = Array.isArray(res?.jobs) ? res.jobs : [];
        for (const job of jobs) {
          window.postMessage({ __ys_cmd__: "dispatch", job, reqId: `${job.orderId}-${Date.now()}` }, "*");
        }
      });
    };
    // v0.9: asıl saat arka plan betiğinde (ys-tick). Aşağıdaki interval yalnız
    // yedek: Chrome gizli sekmede onu dakikada bire düşürür.
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === "ys-tick") {
        window.postMessage({ __ys_cmd__: "refresh-list" }, "*");
        poll();
        sendResponse({ ok: true });
      } else if (msg?.type === "ys-poll-now") {
        poll(true);
      }
      return false;
    });
    setTimeout(poll, 5000);
    setInterval(poll, 20_000);
  }
})();
