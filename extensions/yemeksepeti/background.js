// Arka plan betiği: bridge.js'ten gelen sipariş yakalamalarını sunucuya
// (POST <sunucu>/api/yemeksepeti/ingest) iletir. Sayfa bağlamından değil
// buradan gönderildiği için Yemeksepeti sayfası isteği görmez, CORS gerekmez.

const RELEVANT = /(graphql|deliveries)/i;
const MAX_SENT_KEYS = 500;

// Ayarlar'dan indirilen pakette config.json (sunucu adresi + anahtar) hazır
// gelir. Kurulumda/yenilemede depoya yazılır → kasada elle giriş gerekmez.
chrome.runtime.onInstalled.addListener(async () => {
  try {
    const res = await fetch(chrome.runtime.getURL("config.json"));
    if (!res.ok) return;
    const cfg = await res.json();
    if (cfg?.serverUrl && cfg?.token) {
      await chrome.storage.local.set({
        serverUrl: String(cfg.serverUrl).replace(/\/+$/, ""),
        token: String(cfg.token),
        lastSync: null,
        sentKeys: [],
      });
    }
  } catch {
    /* config.json yok (elle kurulum) → popup'tan girilir */
  }
});

// Tüm gövdenin kısa özeti — aynı yanıtı tekrar göndermemek için.
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const keyOf = (c) => `${String(c.url).split("?")[0]}|${c.body.length}|${hash(c.body)}`;

async function send(captures, tabId) {
  const { serverUrl, token, sentKeys = [] } = await chrome.storage.local.get([
    "serverUrl",
    "token",
    "sentKeys",
  ]);
  if (!serverUrl || !token) return;

  // Panel listeyi ~10 sn'de bir yeniler; değişmeyen yanıtı tekrar gönderme.
  const sent = new Set(sentKeys);
  const fresh = [];
  for (const c of captures) {
    if (!RELEVANT.test(String(c.url)) || typeof c.body !== "string") continue;
    const k = keyOf(c);
    if (sent.has(k)) continue;
    sent.add(k);
    fresh.push({ c, k });
  }
  if (!fresh.length) return;

  let lastSync;
  try {
    const res = await fetch(`${serverUrl.replace(/\/+$/, "")}/api/yemeksepeti/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ captures: fresh.map((f) => f.c) }),
      signal: AbortSignal.timeout(20_000),
    });
    const json = await res.json().catch(() => ({}));
    lastSync = res.ok
      ? { ok: true, at: Date.now(), orders: json.orders ?? 0, raw: json.raw ?? 0 }
      : { ok: false, at: Date.now(), error: json.error || `HTTP ${res.status}` };
  } catch (err) {
    lastSync = { ok: false, at: Date.now(), error: String(err?.message || err) };
  }

  // Sadece başarılı gönderimler "gönderildi" sayılır; hata olursa sonraki
  // yenilemede tekrar denenir.
  const update = { lastSync };
  if (lastSync.ok) {
    update.sentKeys = [...sentKeys, ...fresh.map((f) => f.k)].slice(-MAX_SENT_KEYS);
  }
  await chrome.storage.local.set(update);
  // v0.9: canlı sipariş gitti → kabul işi hemen sorulsun (20 sn'lik tur beklenmesin).
  if (lastSync.ok && lastSync.orders > 0 && tabId != null && fresh.some((f) => /deliveries/i.test(String(f.c.url)))) {
    chrome.tabs.sendMessage(tabId, { type: "ys-poll-now" }, { frameId: 0 }).catch(() => {});
  }
}

// ── Uyanık tutma (v0.9) ──────────────────────────────────────────────────────
// Chrome arka plandaki sekmenin zamanlayıcılarını dakikada bire düşürür, Bellek
// Tasarrufu ise sekmeyi tamamen boşaltır → sipariş geç görülüyor/kaçıyordu.
// Saat artık burada: 10 sn'de bir panel sekmesi dürtülür (mesajlar yavaşlatılmaz).
//   - sekme "boşaltılamaz" işaretlenir; yine de boşaltılmışsa yeniden yüklenir
//   - 1 dk cevap vermeyen sekme (dondu, çöktü, eklenti güncellendi) yenilenir
//   - panel açıkken bilgisayar uykuya geçmez (ekran kapanabilir)
// Her turdaki chrome.* çağrısı bu betiği de uyanık tutar; yine de kapanırsa
// 30 sn'lik alarm yeniden başlatır.
const TICK_MS = 10_000;
const MISS_LIMIT = 6;
const RELOAD_GAP_MS = 3 * 60_000;
const PANEL_TAB = /^https:\/\/(?!www\.)([a-z0-9-]+\.)+yemeksepeti\.com\//i;
const misses = new Map(); // sekme → art arda cevapsız dürtme
const reloads = new Map(); // sekme → son yenileme anı
let ticking = 0;
let awake = false;

const timeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("cevap yok")), ms))]);

async function reloadTab(id) {
  if (Date.now() - (reloads.get(id) || 0) < RELOAD_GAP_MS) return;
  reloads.set(id, Date.now());
  misses.delete(id);
  await chrome.tabs.reload(id).catch(() => {});
}

async function tickTab(tab) {
  if (tab.autoDiscardable) await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
  if (tab.discarded) return reloadTab(tab.id);
  try {
    await timeout(chrome.tabs.sendMessage(tab.id, { type: "ys-tick" }, { frameId: 0 }), 8000);
    misses.delete(tab.id);
  } catch {
    const n = (misses.get(tab.id) || 0) + 1;
    misses.set(tab.id, n);
    if (n >= MISS_LIMIT) await reloadTab(tab.id);
  }
}

async function tick() {
  if (ticking && Date.now() - ticking < 30_000) return;
  ticking = Date.now();
  try {
    const tabs = (await chrome.tabs.query({ url: "https://*.yemeksepeti.com/*" })).filter((t) => PANEL_TAB.test(t.url || ""));
    if (tabs.length > 0 !== awake) {
      awake = tabs.length > 0;
      if (awake) chrome.power.requestKeepAwake("system");
      else chrome.power.releaseKeepAwake();
    }
    await Promise.all(tabs.map(tickTab));
  } catch {
    /* sonraki turda yeniden */
  } finally {
    ticking = 0;
  }
}

chrome.alarms.create("ys-tick", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => void tick());
chrome.runtime.onStartup.addListener(() => void tick());
setInterval(() => void tick(), TICK_MS);
void tick();

// ── Otomatik "yola çıktı" (v0.5) ─────────────────────────────────────────────
async function api(path, init) {
  const { serverUrl, token } = await chrome.storage.local.get(["serverUrl", "token"]);
  if (!serverUrl || !token) return null;
  // Zaman aşımı şart: cevapsız kalan istek sekmenin iş sormasını kilitliyordu
  // (bridge.js "busy" bayrağı) → kabul 8 dk penceresini kaçırıyordu.
  const res = await fetch(`${serverUrl.replace(/\/+$/, "")}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  return res.ok ? res.json().catch(() => ({})) : null;
}

// Otomatik "yola çıktı"yı arka plandan gönderir (v0.6). Sayfadan gönderince
// tarayıcı çapraz istek kuralı yüzünden "Failed to fetch" ile kesiyordu;
// eklentinin kendi isteğinde bu engel yok. Yemeksepeti sunucusu isteği panel
// sayfasından gelmiş gibi görsün diye Origin/Referer panelin adresi yapılır.
// Yalnız …/deliveries/oma_…/state adresine PUT kabul edilir.
const JOB_URL = /^https:\/\/vendor-api-[a-z]+\.me\.restaurant-partners\.com\/api\/1\/deliveries\/oma_[\w-]+\/state$/;
const PANEL_ORIGIN = /^https:\/\/([a-z0-9-]+\.)*yemeksepeti\.com$/;
const ORIGIN_RULE_ID = 7101;

async function setOriginRule(panelOrigin) {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ORIGIN_RULE_ID],
      addRules: [
        {
          id: ORIGIN_RULE_ID,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              { header: "origin", operation: "set", value: panelOrigin },
              { header: "referer", operation: "set", value: `${panelOrigin}/` },
            ],
          },
          condition: {
            urlFilter: "||restaurant-partners.com/api/1/deliveries/",
            requestMethods: ["put"],
            tabIds: [-1], // yalnız eklentinin kendi istekleri (sekmeler değil)
          },
        },
      ],
    });
  } catch {
    /* izin yoksa Origin değişmeden gider */
  }
}

async function bgDispatch(req) {
  const url = String(req?.url || "");
  if (!JOB_URL.test(url)) return { error: "geçersiz adres" };
  if (typeof req.body !== "string" || req.body.length > 2000) return { error: "geçersiz içerik" };
  const panelOrigin = String(req.panelOrigin || "");
  if (PANEL_ORIGIN.test(panelOrigin)) await setOriginRule(panelOrigin);
  const headers = {};
  for (const [k, v] of Object.entries(req.headers || {})) {
    if (typeof v === "string" && /^[a-z0-9-]+$/i.test(k)) headers[k] = v;
  }
  // Süre sınırı: asılı kalan istek kabulü geciktirmesin (sayfa 20 sn bekler).
  const run = (credentials) =>
    fetch(url, { method: "PUT", headers, body: req.body, credentials, signal: AbortSignal.timeout(15_000) });
  let res;
  try {
    res = await run("include");
  } catch (err) {
    if (err?.name === "TimeoutError") throw err;
    res = await run("omit");
  }
  const text = await res.text().catch(() => "");
  return { status: res.status, text: text.slice(0, 200_000) };
}

// ── Canlı sipariş listesi (v0.9) ─────────────────────────────────────────────
// Sekme arka plandayken panel listesini seyrek yeniler; hook.js aynı sorguyu
// tekrarlar, sayfadan gidemezse buradan gönderilir. Yalnız okuma (GET).
const LIST_URL = /^https:\/\/vendor-api-[a-z]+\.me\.restaurant-partners\.com\/api\/\d+\/deliveries-web(\?|$)/;
const LIST_RULE_ID = 7103;

async function bgList(req) {
  const url = String(req?.url || "");
  if (!LIST_URL.test(url)) return { error: "geçersiz adres" };
  const panelOrigin = String(req.panelOrigin || "");
  if (PANEL_ORIGIN.test(panelOrigin)) {
    await chrome.declarativeNetRequest
      .updateSessionRules({
        removeRuleIds: [LIST_RULE_ID],
        addRules: [
          {
            id: LIST_RULE_ID,
            priority: 1,
            action: {
              type: "modifyHeaders",
              requestHeaders: [
                { header: "origin", operation: "set", value: panelOrigin },
                { header: "referer", operation: "set", value: `${panelOrigin}/` },
              ],
            },
            condition: { urlFilter: "/deliveries-web", requestMethods: ["get"], tabIds: [-1] },
          },
        ],
      })
      .catch(() => {});
  }
  const headers = {};
  for (const [k, v] of Object.entries(req.headers || {})) {
    if (typeof v === "string" && /^[a-z0-9-]+$/i.test(k)) headers[k] = v;
  }
  const res = await fetch(url, { headers, credentials: "include", cache: "no-store", signal: AbortSignal.timeout(15_000) });
  return { status: res.status, text: (await res.text().catch(() => "")).slice(0, 300_000) };
}

// ── Hakediş otomatik çekme (v0.8) ────────────────────────────────────────────
// Sayfadan gidemezse geçmiş/detay sorgusu buradan gönderilir. Yalnız
// …portal.restaurant/graphql adresine POST kabul edilir (okuma sorgusu).
const GQL_URL = /^https:\/\/[a-z0-9.-]+\.portal\.restaurant\/graphql(\?|$)/i;
const GQL_RULE_ID = 7102;

async function setGqlOriginRule(panelOrigin) {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [GQL_RULE_ID],
      addRules: [
        {
          id: GQL_RULE_ID,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              { header: "origin", operation: "set", value: panelOrigin },
              { header: "referer", operation: "set", value: `${panelOrigin}/` },
            ],
          },
          condition: { urlFilter: "||portal.restaurant/graphql", requestMethods: ["post"], tabIds: [-1] },
        },
      ],
    });
  } catch {
    /* izin yoksa Origin değişmeden gider */
  }
}

async function bgGql(req) {
  const url = String(req?.url || "");
  if (!GQL_URL.test(url)) return { error: "geçersiz adres" };
  if (typeof req.body !== "string" || req.body.length > 20_000 || /\bmutation\b/i.test(req.body)) {
    return { error: "geçersiz içerik" };
  }
  const panelOrigin = String(req.panelOrigin || "");
  if (PANEL_ORIGIN.test(panelOrigin)) await setGqlOriginRule(panelOrigin);
  const headers = {};
  for (const [k, v] of Object.entries(req.headers || {})) {
    if (typeof v === "string" && /^[a-z0-9-]+$/i.test(k)) headers[k] = v;
  }
  const res = await fetch(url, { method: "POST", headers, body: req.body, credentials: "include" });
  const text = await res.text().catch(() => "");
  return { status: res.status, text: text.slice(0, 300_000) };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "ys-bg-list" && msg.req) {
    bgList(msg.req)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: String(err?.message || err).slice(0, 300) }));
    return true;
  }
  if (msg?.type === "ys-billing-jobs") {
    api("/api/yemeksepeti/billing", { method: "GET" })
      .then((json) => sendResponse({ orderIds: json?.orderIds ?? [], jobs: json?.jobs ?? [] }))
      .catch(() => sendResponse({ orderIds: [], jobs: [] }));
    return true;
  }
  if (msg?.type === "ys-billing-report" && msg.report) {
    api("/api/yemeksepeti/billing", { method: "POST", body: JSON.stringify(msg.report) }).catch(() => {});
    return false;
  }
  if (msg?.type === "ys-bg-gql" && msg.req) {
    bgGql(msg.req)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: String(err?.message || err).slice(0, 300) }));
    return true;
  }
  if (msg?.type === "ys-captures" && Array.isArray(msg.captures)) {
    void send(msg.captures, sender.tab?.id);
    return false;
  }
  if (msg?.type === "ys-dispatch-poll") {
    // v + list: panel "eklenti çalışıyor, liste şu kadar sn önce geldi" bilsin.
    const q = new URLSearchParams({ v: chrome.runtime.getManifest().version, list: String(msg.listAge ?? "") });
    api(`/api/yemeksepeti/dispatch?${q}`, { method: "GET" })
      .then((json) => sendResponse({ jobs: json?.jobs ?? [] }))
      .catch(() => sendResponse({ jobs: [] }));
    return true; // yanıt asenkron
  }
  if (msg?.type === "ys-bg-fetch" && msg.req) {
    bgDispatch(msg.req)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: String(err?.message || err).slice(0, 300) }));
    return true;
  }
  if (msg?.type === "ys-dispatch-result" && msg.result) {
    api("/api/yemeksepeti/dispatch", {
      method: "POST",
      body: JSON.stringify({ type: "result", ...msg.result }),
    }).catch(() => {});
    return false;
  }
  if (msg?.type === "ys-learned" && msg.entry) {
    api("/api/yemeksepeti/dispatch", {
      method: "POST",
      body: JSON.stringify({ type: "learned", ...msg.entry }),
    }).catch(() => {});
    return false;
  }
  return false;
});
