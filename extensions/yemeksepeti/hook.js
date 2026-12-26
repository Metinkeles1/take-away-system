// Sayfanın kendi bağlamında çalışır (MAIN world). Panelin sunucudan aldığı
// JSON yanıtlarını ve canlı bağlantı (WebSocket) mesajlarını okur, kopyasını
// bridge.js'e iletir. Hiçbir isteği değiştirmez; tek istisna otomatik
// "yola çıktı" (aşağıda).
(() => {
  if (window.__ysBridgeHooked) return;
  window.__ysBridgeHooked = true;

  const TAG = "__ys_capture__";
  const MAX_BODY = 300_000; // ~300 KB üstü yanıtları atla (resim/dev listeler)

  function looksJson(text) {
    if (typeof text !== "string") return false;
    const t = text.trimStart();
    return t.startsWith("{") || t.startsWith("[");
  }

  // Sadece sipariş verisi taşıyan servisler. Çeviri, reklam, analiz gürültüsü
  // ve özellikle oturum/giriş uçları (token içerir) ASLA kaydedilmez.
  const ALLOW = /(restaurant-partners\.com|portal\.restaurant)/i;
  const DENY = /(auth|token|login|password|contacts|px-cloud|collector|translations|usercentrics|appcues|perseus|fwf)/i;
  const SECRET_BODY = /"(access_token|refresh_token|device_token|id_token)"/;

  // ── Otomatik "yola çıktı" (v0.5) ─────────────────────────────────────────
  // Panelin Yemeksepeti sunucusuna eklediği başlıklar (giriş anahtarı dahil)
  // SADECE bu sekmenin hafızasında tutulur — hiçbir yere gönderilmez/yazılmaz.
  // Sunucumuza yalnız başlık ADLARI raporlanır (teşhis için).
  // v0.8: geçmiş/detay sorgusunun (portal.restaurant graphql) başlıkları da —
  // hakedişi panelin oturumuyla kendimiz çekebilmek için.
  const PARTNER_API = /(restaurant-partners\.com|portal\.restaurant)/i;
  const SKIP_HEADER = /^(content-type|content-length|accept|accept-language)$/i;
  // Sunucu (host) başına ayrı tutulur: başka bir restaurant-partners alt
  // alanına giden başlık, vendor-api'nin izin listesinde yoksa tarayıcı isteği
  // ("Failed to fetch") keser.
  const headersByHost = {};
  function hostOf(url) {
    try {
      return new URL(String(url), location.href).host;
    } catch {
      return "";
    }
  }
  function rememberHeader(url, name, value) {
    try {
      if (!PARTNER_API.test(String(url)) || !name || SKIP_HEADER.test(name)) return;
      const h = hostOf(url);
      if (!h) return;
      (headersByHost[h] ||= {})[String(name).toLowerCase()] = String(value);
    } catch {
      /* yoksay */
    }
  }
  const headersFor = (url) => headersByHost[hostOf(url)] || {};
  function rememberHeaders(url, headers) {
    if (!headers) return;
    try {
      if (typeof Headers !== "undefined" && headers instanceof Headers) {
        headers.forEach((v, k) => rememberHeader(url, k, v));
      } else if (Array.isArray(headers)) {
        for (const [k, v] of headers) rememberHeader(url, k, v);
      } else if (typeof headers === "object") {
        for (const k of Object.keys(headers)) rememberHeader(url, k, headers[k]);
      }
    } catch {
      /* yoksay */
    }
  }

  // Kasada elle basılan durum değişikliği (…/deliveries/oma_…/state): panelin
  // GÖNDERDİĞİ içerik öğrenilir (başlık değerleri hariç). v0.7: o istekte
  // GERÇEKTEN kullanılan başlık adları + az önce tıklanan buton yazısı da.
  const STATE_URL = /\/api\/1\/deliveries\/(oma_[\w-]+)\/state(\?|$)/;
  const stateSeen = {}; // oma_… → son başarılı PUT'un yanıt durumu (ui-click doğrulaması)
  const recentClicks = []; // { text, at } — elle basılan butonlar (yalnız yazı)
  const BAD_TEXT = /\d{5,}/; // telefon vb. içeren yazılar kaydedilmez
  function btnText(el) {
    return String(el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
  }
  document.addEventListener(
    "click",
    (ev) => {
      try {
        const el = ev.target?.closest?.("button,[role=button],a");
        const t = btnText(el);
        if (!t || t.length > 40 || BAD_TEXT.test(t)) return;
        recentClicks.push({ text: t, at: Date.now() });
        if (recentClicks.length > 5) recentClicks.shift();
      } catch {
        /* yoksay */
      }
    },
    true,
  );
  function learn(url, method, reqBody, status, resText, sentHeaderNames) {
    try {
      const m = String(url).match(STATE_URL);
      if (!m || method === "GET") return;
      let state;
      try {
        state = JSON.parse(resText)?.state;
      } catch {
        /* yoksay */
      }
      if (status >= 200 && status < 300 && typeof state === "string") stateSeen[m[1]] = state;
      const now = Date.now();
      window.postMessage(
        {
          __ys_learn__: true,
          url: String(url).split("?")[0],
          method,
          requestBody: typeof reqBody === "string" ? reqBody.slice(0, 2000) : reqBody == null ? "" : "[metin değil]",
          httpStatus: status,
          responseState: typeof state === "string" ? state : undefined,
          headerNames: Object.keys(headersFor(url)),
          putHeaderNames: Array.isArray(sentHeaderNames) ? sentHeaderNames : undefined,
          clickTexts: recentClicks.filter((c) => now - c.at < 15_000).map((c) => c.text).slice(-3),
        },
        "*",
      );
    } catch {
      /* yoksay */
    }
  }
  // Bir isteğin başlık ADLARI (fetch argümanlarından).
  function headerNamesOf(h) {
    const out = [];
    try {
      if (!h) return out;
      if (typeof Headers !== "undefined" && h instanceof Headers) h.forEach((_v, k) => out.push(k.toLowerCase()));
      else if (Array.isArray(h)) for (const [k] of h) out.push(String(k).toLowerCase());
      else if (typeof h === "object") for (const k of Object.keys(h)) out.push(k.toLowerCase());
    } catch {
      /* yoksay */
    }
    return out;
  }

  // Sunucudan gelen iş (v0.7): gönderme YOLLARINI sırayla dener, ilk tutanda
  // durur. Her yol ayrı satır olarak raporlanır → hangisinin çalıştığı tek
  // denemede görülür; sunucu tutanı hatırlar ve sonraki işlerde önce onu verir.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Arka plandan gönderme: bridge.js → background.js → sonuç geri gelir.
  function bgFetch(req) {
    return new Promise((resolve) => {
      const reqId = `bg-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const onMsg = (ev) => {
        if (ev.source !== window || ev.data?.__ys_bgfetch_result__ !== true || ev.data.reqId !== reqId) return;
        window.removeEventListener("message", onMsg);
        clearTimeout(t);
        resolve(ev.data.result || { error: "boş yanıt" });
      };
      const t = setTimeout(() => {
        window.removeEventListener("message", onMsg);
        resolve({ error: "arka plan yanıt vermedi (eklenti yeniden yüklenmiş olabilir — sayfayı yenileyin)" });
      }, 20_000);
      window.addEventListener("message", onMsg);
      window.postMessage({ __ys_bgfetch__: true, reqId, req }, "*");
    });
  }

  // XMLHttpRequest ile gönder (panelin — ve bot korumasının — sarmaladığı sınıf).
  function xhrSend(url, headers, body) {
    return new Promise((resolve, reject) => {
      try {
        const x = new window.XMLHttpRequest();
        x.open("PUT", url, true);
        x.withCredentials = true;
        for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
        x.onload = () => resolve({ status: x.status, text: String(x.responseText || "") });
        x.onerror = () => reject(new Error("XHR ağ hatası"));
        x.ontimeout = () => reject(new Error("XHR zaman aşımı"));
        x.timeout = 20_000;
        x.send(body);
      } catch (e) {
        reject(e);
      }
    });
  }
  const fetchToRes = async (p) => {
    const r = await p;
    return { status: r.status, text: await r.text().catch(() => "") };
  };

  // ── ui-click: paneldeki butona eklentinin kendisi tıklar ──
  const NEVER = /(iptal|reddet|vazge[çc]|cancel|reject|sil|kapat$|geri)/i;
  const DEFAULT_BTN = [
    /^yola [çc][ıi]kt[ıi]/i,
    /^yola [çc][ıi]kar/i,
    /^yolda/i,
    /^kuryeye (teslim|verildi)/i,
    /^g[öo]nderildi/i,
    /^teslimata/i,
    /^sipari[şs]i g[öo]nder/i,
    /^dispatch/i,
    /^picked up/i,
  ];
  const CONFIRM_BTN = /^(onayla|evet|tamam|yola [çc][ıi]kt[ıi]|g[öo]nder|confirm|ok)$/i;
  const visible = (el) => {
    const r = el.getBoundingClientRect?.();
    return !!r && r.width > 0 && r.height > 0 && !el.disabled && el.getAttribute("aria-disabled") !== "true";
  };
  const buttons = (root) =>
    [...root.querySelectorAll("button,[role=button]")].filter(visible).filter((b) => {
      const t = btnText(b);
      return t && t.length <= 40 && !NEVER.test(t);
    });
  function matcher(job) {
    const exact = (Array.isArray(job.buttonTexts) ? job.buttonTexts : []).map((t) => String(t).toLowerCase());
    return (b) => {
      const t = btnText(b);
      return exact.includes(t.toLowerCase()) || DEFAULT_BTN.some((re) => re.test(t));
    };
  }
  // Sipariş kısa numarasını taşıyan yaprak öğeler ("#355", "355", "Sipariş #355").
  function codeEls(code) {
    if (!code) return [];
    const re = new RegExp(`^(sipari[şs]\\s*)?(no\\.?\\s*)?#?\\s*${code}$`, "i");
    return [...document.querySelectorAll("body *")].filter(
      (el) => el.childElementCount === 0 && re.test(btnText(el)) && visible(el),
    );
  }
  const OTHER_CODE = /^#\d{2,6}$/;
  // Kodun etrafındaki, BAŞKA sipariş numarası içermeyen en geniş kapta buton ara.
  function findNear(code, match) {
    for (const el of codeEls(code)) {
      let node = el;
      for (let i = 0; i < 12 && node && node !== document.body; i++) {
        node = node.parentElement;
        if (!node) break;
        const others = [...node.querySelectorAll("*")].filter(
          (c) => c.childElementCount === 0 && OTHER_CODE.test(btnText(c)) && btnText(c) !== `#${code}`,
        );
        if (others.length) break; // sipariş listesine taştı → dur
        const b = buttons(node).find(match);
        if (b) return b;
      }
    }
    return null;
  }
  // Açılan detay penceresinde (kodu içeren) buton ara.
  function findInDialog(code, match) {
    const dialogs = [...document.querySelectorAll("[role=dialog],[aria-modal=true],aside,[class*=drawer i],[class*=modal i]")]
      .filter(visible)
      .filter((d) => btnText(d).includes(code));
    for (const d of dialogs) {
      const b = buttons(d).find(match);
      if (b) return b;
    }
    return null;
  }
  async function uiClick(job) {
    const code = String(job.shortCode || "");
    if (!code) return { error: "siparişin kısa numarası yok" };
    if (window !== window.top) return { error: "çerçeve içinde" };
    const match = matcher(job);
    let btn = findNear(code, match) || findInDialog(code, match);
    if (!btn) {
      // Siparişi aç (karta tıklamak zararsız) ve detayda tekrar ara.
      const el = codeEls(code)[0];
      if (el) {
        (el.closest("button,[role=button],a,li,tr,[class*=card i]") || el).click();
        await sleep(1800);
        btn = findInDialog(code, match) || findNear(code, match);
      }
    }
    if (!btn) {
      const seen = [...new Set(buttons(document).map(btnText).filter((t) => !BAD_TEXT.test(t)))].slice(0, 25);
      return {
        error: `${codeEls(code).length ? "sipariş bulundu ama" : "sipariş #" + code + " ekranda yok,"} "yola çıktı" butonu bulunamadı. Görünen butonlar: ${seen.join(" | ") || "—"}`,
      };
    }
    const clicked = btnText(btn);
    btn.click();
    // Onay penceresi çıkarsa onayla.
    for (let i = 0; i < 10 && stateSeen[job.liveId] !== "CLOSED"; i++) {
      await sleep(300);
      const ok = [...document.querySelectorAll("[role=dialog] button,[aria-modal=true] button")]
        .filter(visible)
        .find((b) => b !== btn && CONFIRM_BTN.test(btnText(b)) && !NEVER.test(btnText(b)));
      if (ok) {
        ok.click();
        break;
      }
    }
    // Panelin kendi isteği (learn) "CLOSED" görünce başarı.
    for (let i = 0; i < 40 && stateSeen[job.liveId] !== "CLOSED"; i++) await sleep(250);
    return stateSeen[job.liveId] === "CLOSED"
      ? { status: 200, text: JSON.stringify({ state: "CLOSED" }), info: `"${clicked}" tıklandı` }
      : { error: `"${clicked}" tıklandı ama 10 sn içinde yola çıktı görünmedi` };
  }

  const JOB_URL = /^https:\/\/vendor-api-[a-z]+\.me\.restaurant-partners\.com\/api\/1\/deliveries\/oma_[\w-]+\/state$/;
  const ALL_METHODS = ["page-exact", "background", "page-xhr", "page-wrapped", "page-fetch", "ui-click"];
  async function runJob(job) {
    const attempts = [];
    const panelHeaders = headersFor(job?.url);
    const headerNames = Object.keys(panelHeaders);
    if (!job || !JOB_URL.test(String(job.url)) || job.method !== "PUT" || !Array.isArray(job.variants)) {
      return { orderId: job?.orderId, attempts, headerNames, error: "Geçersiz iş (adres/yöntem)" };
    }
    const variant = job.variants.find((v) => typeof v?.body === "string" && v.body.length <= 2000);
    if (!variant) return { orderId: job.orderId, attempts, headerNames, error: "İçerik yok" };
    const methods = (Array.isArray(job.methods) && job.methods.length ? job.methods : ALL_METHODS).filter((m) =>
      ALL_METHODS.includes(m),
    );
    const allHeaders = { ...panelHeaders, "content-type": "application/json" };
    // Panelin "yola çıktı"da gerçekten gönderdiği başlıklar (adlar sunucudan,
    // değerler bu sekmenin hafızasından).
    const exactNames = (Array.isArray(job.putHeaderNames) ? job.putHeaderNames : []).map((n) => String(n).toLowerCase());
    const exactHeaders = { "content-type": "application/json" };
    for (const n of exactNames) if (panelHeaders[n] != null) exactHeaders[n] = panelHeaders[n];

    for (const m of methods) {
      // Önceki yol hata verse de isteği iletmiş olabilir → zaten yola çıktıysa dur.
      if (stateSeen[job.liveId] === "CLOSED") break;
      const a = { variant: String(variant.name ?? ""), body: variant.body, via: m };
      try {
        let res;
        if (m === "page-exact") {
          if (!exactNames.length) throw new Error("atlandı: panelin gerçek başlıkları henüz öğrenilmedi");
          const send = (credentials) =>
            fetchToRes(origFetch(job.url, { method: "PUT", headers: exactHeaders, body: variant.body, credentials }));
          try {
            res = await send("same-origin");
          } catch {
            res = await send("include");
          }
        } else if (m === "background") {
          const bg = await bgFetch({ url: job.url, headers: allHeaders, body: variant.body, panelOrigin: location.origin });
          if (bg.error) throw new Error(bg.error);
          res = { status: bg.status, text: bg.text ?? "" };
        } else if (m === "page-xhr") {
          res = await xhrSend(job.url, allHeaders, variant.body);
        } else if (m === "page-wrapped") {
          res = await fetchToRes(window.fetch(job.url, { method: "PUT", headers: allHeaders, body: variant.body, credentials: "include" }));
        } else if (m === "page-fetch") {
          try {
            res = await fetchToRes(origFetch(job.url, { method: "PUT", headers: allHeaders, body: variant.body, credentials: "same-origin" }));
          } catch {
            res = await fetchToRes(origFetch(job.url, { method: "PUT", headers: allHeaders, body: variant.body, credentials: "include" }));
          }
        } else if (m === "ui-click") {
          const r = await uiClick(job);
          if (r.error) throw new Error(r.error);
          res = r;
        }
        a.httpStatus = res.status;
        let json = null;
        try {
          json = JSON.parse(res.text);
        } catch {
          /* yoksay */
        }
        const ok2xx = res.status >= 200 && res.status < 300;
        a.responseState = typeof json?.state === "string" ? json.state : undefined;
        a.ok = ok2xx && (a.responseState === "CLOSED" || !!json?.transport?.dispatchedAt);
        // Hata yanıtında kısa açıklama (başarılı yanıt müşteri bilgisi içerir → yazılmaz).
        if (!ok2xx) {
          const msg = json && (json.message || json.error || json.code || json.errors);
          a.info = (msg ? JSON.stringify(msg) : res.text).slice(0, 300);
        } else if (res.info) a.info = res.info;
        else if (!a.ok) a.info = "2xx ama yanıtta yola çıktı görünmüyor";
        attempts.push(a);
        if (ok2xx) break; // durum değişti → başka yol deneme
      } catch (err) {
        a.info = String(err?.message || err).slice(0, 400);
        attempts.push(a);
      }
    }
    return { orderId: job.orderId, liveId: job.liveId, attempts, headerNames };
  }

  window.addEventListener("message", (ev) => {
    if (ev.source !== window || !ev.data || ev.data.__ys_cmd__ !== "dispatch") return;
    const { job, reqId } = ev.data;
    runJob(job).then((result) => window.postMessage({ __ys_result__: true, reqId, result }, "*"));
  });

  // ── Canlı sipariş listesini taze tutma (v0.9) ────────────────────────────
  // Sekme gizliyken panel listesini dakikada bir yeniler. Arka plan betiği 10
  // sn'de bir dürter; panelin son listesi 12 sn'den eskiyse AYNI sorgu (GET,
  // panelin başlıklarıyla) tekrarlanır. Panel kendisi yeniliyorsa hiç istek
  // atılmaz → toplam istek, sekmenin açık olduğu halden fazla olmaz.
  const LIST_URL = /^https:\/\/vendor-api-[a-z]+\.me\.restaurant-partners\.com\/api\/\d+\/deliveries-web(\?|$)/;
  let listReq = null; // { url, names, at }
  let listVia = null; // tutan yol
  let listWaitUntil = 0;
  let refreshing = 0;
  function noteList(url, method, status, names) {
    const u = String(url);
    if (method === "GET" && status === 200 && LIST_URL.test(u)) {
      listReq = { url: u, names: names || [], at: Date.now() };
      listWaitUntil = 0;
    }
  }
  function bgList(req) {
    return new Promise((resolve) => {
      const reqId = `list-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const done = (r) => {
        window.removeEventListener("message", onMsg);
        clearTimeout(t);
        resolve(r);
      };
      const onMsg = (ev) => {
        if (ev.source !== window || ev.data?.__ys_bglist_result__ !== true || ev.data.reqId !== reqId) return;
        done(ev.data.result || { error: "boş yanıt" });
      };
      const t = setTimeout(() => done({ error: "arka plan yanıt vermedi" }), 20_000);
      window.addEventListener("message", onMsg);
      window.postMessage({ __ys_bglist__: true, reqId, req }, "*");
    });
  }
  async function refreshList() {
    const now = Date.now();
    if (!listReq || now - listReq.at < 12_000 || now < listWaitUntil) return;
    if (refreshing && now - refreshing < 45_000) return;
    refreshing = now;
    const { url, names } = listReq;
    const known = headersFor(url);
    const headers = {};
    for (const n of names) if (known[n] != null) headers[n] = known[n];
    try {
      for (const via of listVia ? [listVia] : ["page", "background"]) {
        try {
          let res;
          if (via === "background") {
            res = await bgList({ url, headers, panelOrigin: location.origin });
            if (res.error) throw new Error(res.error);
          } else {
            res = await fetchToRes(
              origFetch(url, { headers, credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(15_000) }),
            );
          }
          if (res.status === 200 && looksJson(res.text)) {
            listVia = via;
            if (listReq.at < now) listReq.at = Date.now();
            emit("fetch", url, "GET", 200, res.text);
            return;
          }
        } catch {
          /* sıradaki yol */
        }
      }
      // Oturum düştü / ağ yok: panel kendi listesini alana dek seyrek dene.
      listVia = null;
      listWaitUntil = Date.now() + 30_000;
    } finally {
      refreshing = 0;
    }
  }
  window.addEventListener("message", (ev) => {
    if (ev.source === window && ev.data?.__ys_cmd__ === "refresh-list" && window === window.top) void refreshList();
  });
  // Kilit tutan sekmeyi Chrome dondurmaz.
  try {
    if (window === window.top) navigator.locks?.request("ys-bridge", { mode: "shared" }, () => new Promise(() => {}))?.catch(() => {});
  } catch {
    /* yoksay */
  }

  // ── Hakediş otomatik çekme (v0.8) ────────────────────────────────────────
  // Panelin "geçmiş siparişler" (listOrders) ve "sipariş detayı" (order)
  // sorgularının İÇERİĞİ öğrenilir (başlık değerleri değil) ve eklentinin
  // deposunda saklanır. Sonra ~10 dk'da bir: liste (tarihler bugüne kaydırılır)
  // + sunucunun "hesabı eksik" dediği siparişlerin detayı, panelin oturumuyla
  // çekilir. Yanıtlar normal yakalama yolundan sunucuya gider. Yalnız okuma.
  const GQL_URL = /^https:\/\/[a-z0-9.-]+\.portal\.restaurant\/graphql/i;
  let gqlTpl = { list: null, detail: null }; // { url, body, at, orderId? }
  const dig = (o, ...path) => path.reduce((c, k) => (c && typeof c === "object" ? c[k] : undefined), o);

  function learnGql(url, method, reqBody, resText) {
    try {
      if (method !== "POST" || !GQL_URL.test(String(url)) || typeof reqBody !== "string") return;
      if (reqBody.length > 20_000 || SECRET_BODY.test(reqBody)) return;
      let json;
      try {
        json = JSON.parse(resText);
      } catch {
        return;
      }
      const u = String(url).split("#")[0];
      let kind = null;
      let orderId;
      let placedAt;
      if (Array.isArray(dig(json, "data", "orders", "listOrders", "orders"))) kind = "list";
      else {
        orderId = dig(json, "data", "orders", "order", "order", "orderId");
        placedAt = dig(json, "data", "orders", "order", "order", "placedTimestamp");
        if (typeof orderId === "string" && reqBody.includes(orderId)) kind = "detail";
      }
      if (!kind) return;
      const tpl = {
        url: u,
        body: reqBody,
        at: Date.now(),
        ...(orderId ? { orderId } : {}),
        // v0.8.1: öğrenilen siparişin zamanı — başka sipariş sorulurken sorgudaki
        // tarihler o siparişin zamanına kaydırılır (aksi halde "Order Not Found").
        ...(typeof placedAt === "string" ? { placedAt } : {}),
      };
      const prev = gqlTpl[kind];
      gqlTpl = { ...gqlTpl, [kind]: tpl };
      if (!prev || prev.body !== tpl.body || prev.url !== tpl.url) {
        window.postMessage({ __ys_gql_tpl__: true, kind, tpl }, "*");
      }
    } catch {
      /* yoksay */
    }
  }

  // Öğrenilen liste sorgusundaki tarihleri "öğrenildiği andan bu yana geçen
  // süre" kadar ileri kaydırır → panel "bugün"ü sorduysa yine bugünü sorar.
  const ISO_RE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
  function shiftDates(v, delta) {
    if (Array.isArray(v)) return v.map((x) => shiftDates(x, delta));
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v)) out[k] = shiftDates(v[k], delta);
      return out;
    }
    if (typeof v === "string" && ISO_RE.test(v)) {
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) return v;
      const n = new Date(d.getTime() + delta);
      if (v.length === 10) return n.toISOString().slice(0, 10);
      // Orijinal biçimi koru (Z / +03:00 / milisaniye).
      const iso = n.toISOString();
      if (/Z$/.test(v)) return /\.\d+Z$/.test(v) ? iso : iso.replace(/\.\d+Z$/, "Z");
      const off = v.match(/([+-]\d{2}):?(\d{2})$/);
      if (off) {
        const mins = (off[1].startsWith("-") ? -1 : 1) * (Math.abs(parseInt(off[1], 10)) * 60 + parseInt(off[2], 10));
        const local = new Date(n.getTime() + mins * 60_000).toISOString().replace(/Z$/, "");
        return (/\.\d+/.test(v) ? local : local.replace(/\.\d+$/, "")) + v.slice(-off[0].length);
      }
      return iso.replace(/Z$/, "");
    }
    if (typeof v === "number" && v > 1.5e12 && v < 4e12) return v + delta; // ms zaman damgası
    if (typeof v === "number" && v > 1.5e9 && v < 4e9) return Math.round(v + delta / 1000); // sn
    return v;
  }
  // Detay sorgusu: sipariş no değişir, sorgudaki tarihler (varsa) hedef siparişin
  // zamanına kaydırılır. Öğrenilen siparişin zamanı yoksa yalnız no değişir.
  function detailBody(tpl, job) {
    const replaced = tpl.body.split(tpl.orderId).join(job.orderId);
    const from = Date.parse(tpl.placedAt || "");
    const to = Date.parse(job.placedAt || "");
    if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) return replaced;
    try {
      return JSON.stringify(shiftDates(JSON.parse(replaced), to - from));
    } catch {
      return replaced;
    }
  }
  // Teşhis için sorgunun yapısı: değişken ADLARI ve tarih/sayı/metin türü (değer yok).
  function shapeOf(v, depth = 0) {
    if (depth > 4) return "…";
    if (Array.isArray(v)) return v.length ? [shapeOf(v[0], depth + 1)] : [];
    if (v && typeof v === "object") {
      const o = {};
      for (const k of Object.keys(v).slice(0, 30)) if (k !== "query") o[k] = shapeOf(v[k], depth + 1);
      return o;
    }
    if (typeof v === "string") return ISO_RE.test(v) ? `tarih:${v.length}` : `metin:${v.length}`;
    return typeof v;
  }
  function tplShape(tpl) {
    try {
      const b = JSON.parse(tpl.body);
      return JSON.stringify({ operationName: b.operationName, variables: shapeOf(b.variables), learnedPlacedAt: !!tpl.placedAt }).slice(0, 1500);
    } catch {
      return "çözülemedi";
    }
  }

  // Gün sınırları kaymasın: tam gün kadar kaydır.
  const DAY = 24 * 60 * 60 * 1000;
  function listBody(tpl) {
    const days = Math.floor((Date.now() - tpl.at) / DAY);
    if (days <= 0) return tpl.body;
    try {
      return JSON.stringify(shiftDates(JSON.parse(tpl.body), days * DAY));
    } catch {
      return tpl.body;
    }
  }

  // Sorgunun başlıkları: önce graphql sunucusu için görülenler; yoksa canlı
  // siparişlerdeki (vendor-api) giriş anahtarı denenir.
  function gqlHeaders(url) {
    const own = headersFor(url);
    const out = { "content-type": "application/json" };
    if (!own.authorization) {
      for (const h of Object.keys(headersByHost)) {
        const a = headersByHost[h].authorization;
        if (a) {
          out.authorization = a;
          break;
        }
      }
    }
    return { ...out, ...own, "content-type": "application/json" };
  }

  function bgGql(req) {
    return new Promise((resolve) => {
      const reqId = `gql-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const onMsg = (ev) => {
        if (ev.source !== window || ev.data?.__ys_bggql_result__ !== true || ev.data.reqId !== reqId) return;
        window.removeEventListener("message", onMsg);
        clearTimeout(t);
        resolve(ev.data.result || { error: "boş yanıt" });
      };
      const t = setTimeout(() => {
        window.removeEventListener("message", onMsg);
        resolve({ error: "arka plan yanıt vermedi" });
      }, 20_000);
      window.addEventListener("message", onMsg);
      window.postMessage({ __ys_bggql__: true, reqId, req }, "*");
    });
  }

  // Sorguyu gönderir: önce sayfadan (panelin kendi isteği gibi), olmazsa
  // eklentinin arka planından. Başarılı yanıt yakalama yoluna verilir.
  let gqlVia = null; // tutan yol hatırlanır
  async function runGql(url, body) {
    const headers = gqlHeaders(url);
    const tries = gqlVia ? [gqlVia] : ["page-omit", "page-include", "background"];
    let lastErr = "";
    for (const via of tries) {
      try {
        let status;
        let text;
        if (via === "background") {
          const r = await bgGql({ url, headers, body, panelOrigin: location.origin });
          if (r.error) throw new Error(r.error);
          status = r.status;
          text = r.text ?? "";
        } else {
          const res = await origFetch(url, {
            method: "POST",
            headers,
            body,
            credentials: via === "page-include" ? "include" : "omit",
          });
          status = res.status;
          text = await res.text().catch(() => "");
        }
        if (status >= 200 && status < 300 && looksJson(text) && !/"errors"\s*:\s*\[\s*\{/.test(text.slice(0, 500))) {
          gqlVia = via;
          emit("fetch", url, "POST", status, text);
          return { ok: true, status, text };
        }
        lastErr = `${via}: HTTP ${status} ${text.slice(0, 160)}`;
        if (status === 401 || status === 403) continue;
      } catch (err) {
        lastErr = `${via}: ${String(err?.message || err).slice(0, 160)}`;
      }
    }
    gqlVia = null;
    return { ok: false, error: lastErr };
  }

  function askBridge(type, payload) {
    return new Promise((resolve) => {
      const reqId = `${type}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const onMsg = (ev) => {
        if (ev.source !== window || ev.data?.__ys_reply__ !== true || ev.data.reqId !== reqId) return;
        window.removeEventListener("message", onMsg);
        clearTimeout(t);
        resolve(ev.data.data);
      };
      const t = setTimeout(() => {
        window.removeEventListener("message", onMsg);
        resolve(null);
      }, 20_000);
      window.addEventListener("message", onMsg);
      window.postMessage({ __ys_ask__: true, type, reqId, payload }, "*");
    });
  }

  let syncing = false;
  async function billingSync() {
    if (syncing || window !== window.top || !/(^|\.)yemeksepeti\.com$/.test(location.hostname)) return;
    syncing = true;
    if (!gqlTpl.list || !gqlTpl.detail) mergeStored(await askBridge("templates"));
    const report = {
      learned: { list: !!gqlTpl.list, detail: !!gqlTpl.detail },
      detailShape: gqlTpl.detail ? tplShape(gqlTpl.detail) : undefined,
    };
    try {
      if (gqlTpl.list) {
        const r = await runGql(gqlTpl.list.url, listBody(gqlTpl.list));
        report.list = r.ok ? { status: r.status } : { error: r.error };
      }
      const jobsRes = await askBridge("billing-jobs");
      // v0.8.1: sunucu { orderId, placedAt } verir; eski sunucu yalnız orderIds.
      const ids = (
        Array.isArray(jobsRes?.jobs)
          ? jobsRes.jobs
          : Array.isArray(jobsRes?.orderIds)
            ? jobsRes.orderIds.map((orderId) => ({ orderId }))
            : []
      ).filter((j) => j && typeof j.orderId === "string");
      if (ids.length && gqlTpl.detail?.orderId) {
        let ok = 0;
        let failed = 0;
        let error;
        for (const job of ids.slice(0, 10)) {
          const id = job.orderId;
          const body = detailBody(gqlTpl.detail, job);
          const r = await runGql(gqlTpl.detail.url, body);
          if (r.ok && r.text.includes(id)) ok++;
          else {
            failed++;
            error = r.error || "yanıtta sipariş yok";
          }
          await sleep(1200);
        }
        report.details = { ok, failed, error };
      } else if (ids.length) {
        report.details = { ok: 0, failed: 0, error: "detay sorgusu henüz öğrenilmedi (panelde bir siparişin detayını bir kez açın)" };
      }
      askBridge("billing-report", report);
    } catch {
      /* yoksay */
    } finally {
      syncing = false;
    }
  }

  // Daha önce (başka oturumda) öğrenilenler eklentinin deposundan.
  function mergeStored(t) {
    if (!t || typeof t !== "object") return;
    // Bu sekmede daha yenisi öğrenildiyse onu koru.
    gqlTpl = {
      list: gqlTpl.list || (t.list && GQL_URL.test(t.list.url) ? t.list : null),
      detail: gqlTpl.detail || (t.detail && GQL_URL.test(t.detail.url) && t.detail.orderId ? t.detail : null),
    };
  }
  if (window === window.top) {
    setTimeout(billingSync, 90_000);
    setInterval(billingSync, 10 * 60 * 1000);
  }

  function emit(kind, url, method, status, body) {
    if (!looksJson(body) || body.length > MAX_BODY) return;
    const u = String(url);
    if (!ALLOW.test(u) || DENY.test(u) || SECRET_BODY.test(body)) return;
    try {
      window.postMessage(
        { [TAG]: true, kind, url: String(url), method, status, body, at: Date.now(), page: location.href },
        "*",
      );
    } catch {
      /* yoksay */
    }
  }

  // fetch
  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = async function (...args) {
      try {
        const r0 = args[0];
        const u0 = typeof r0 === "string" ? r0 : r0?.url;
        rememberHeaders(u0, args[1]?.headers ?? r0?.headers);
      } catch {
        /* yoksay */
      }
      const res = await origFetch.apply(this, args);
      try {
        const ct = res.headers.get("content-type") || "";
        if (ct.includes("json")) {
          const req = args[0];
          const url = typeof req === "string" ? req : req?.url ?? res.url;
          const method = (args[1]?.method || req?.method || "GET").toUpperCase();
          res
            .clone()
            .text()
            .then((t) => {
              noteList(url, method, res.status, headerNamesOf(args[1]?.headers ?? req?.headers));
              emit("fetch", url, method, res.status, t);
              learnGql(url, method, args[1]?.body ?? null, t);
              learn(url, method, args[1]?.body, res.status, t, headerNamesOf(args[1]?.headers ?? req?.headers));
            })
            .catch(() => {});
        }
      } catch {
        /* yoksay */
      }
      return res;
    };
  }

  // XMLHttpRequest
  const XHR = window.XMLHttpRequest;
  if (XHR) {
    const origOpen = XHR.prototype.open;
    const origSend = XHR.prototype.send;
    const origSetHeader = XHR.prototype.setRequestHeader;
    XHR.prototype.setRequestHeader = function (name, value) {
      rememberHeader(this.__ys?.url, name, value);
      try {
        this.__ys?.h?.push(String(name).toLowerCase());
      } catch {
        /* yoksay */
      }
      return origSetHeader.call(this, name, value);
    };
    XHR.prototype.open = function (method, url, ...rest) {
      this.__ys = { method: String(method || "GET").toUpperCase(), url, h: [] };
      return origOpen.call(this, method, url, ...rest);
    };
    XHR.prototype.send = function (...args) {
      const reqBody = args[0];
      this.addEventListener("load", () => {
        try {
          const ct = this.getResponseHeader("content-type") || "";
          if (!ct.includes("json")) return;
          let body;
          if (this.responseType === "" || this.responseType === "text") body = this.responseText;
          else if (this.responseType === "json") body = JSON.stringify(this.response);
          else return;
          noteList(this.__ys?.url ?? this.responseURL, this.__ys?.method ?? "GET", this.status, this.__ys?.h);
          emit("xhr", this.__ys?.url ?? this.responseURL, this.__ys?.method ?? "GET", this.status, body);
          learnGql(this.__ys?.url ?? this.responseURL, this.__ys?.method ?? "GET", reqBody, body);
          learn(this.__ys?.url ?? this.responseURL, this.__ys?.method ?? "GET", reqBody, this.status, body, this.__ys?.h);
        } catch {
          /* yoksay */
        }
      });
      return origSend.apply(this, args);
    };
  }

  // WebSocket — yeni sipariş bildirimleri çoğu panelde buradan gelir.
  const OrigWS = window.WebSocket;
  if (OrigWS) {
    const Wrapped = function (url, protocols) {
      const ws = protocols === undefined ? new OrigWS(url) : new OrigWS(url, protocols);
      ws.addEventListener("message", (ev) => {
        if (typeof ev.data !== "string") return;
        // Socket.IO / STOMP gibi protokoller JSON'un önüne önek koyar ("42[...").
        const i = ev.data.search(/[[{]/);
        if (i < 0 || i > 20) return;
        emit("ws", url, "WS", 0, ev.data.slice(i));
      });
      return ws;
    };
    Wrapped.prototype = OrigWS.prototype;
    Object.assign(Wrapped, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    window.WebSocket = Wrapped;
  }
})();
