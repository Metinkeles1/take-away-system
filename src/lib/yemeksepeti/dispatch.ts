import { connectDB } from "@/lib/mongodb";
import SettingModel from "@/models/Setting";
import YemeksepetiOrderModel from "@/models/YemeksepetiOrder";
import YemeksepetiDispatchLogModel from "@/models/YemeksepetiDispatchLog";

// Otomatik "yola çıktı": kurye bizde "Yola çıktım" deyince sipariş kuyruğa
// girer; kasadaki eklenti kuyruğu alır ve Yemeksepeti panelinin kendi
// oturumuyla PUT …/deliveries/{oma_id}/state gönderir.
//
// İsteğin İÇERİĞİ henüz bilinmiyor (sadece yanıtları gördük: state → CLOSED).
// Bu yüzden tahmini içerikler sırayla denenir; ilk 2xx'te durulur (iki durum
// değişikliği üst üste binmesin). Her deneme YemeksepetiDispatchLog'a yazılır.
// Kasada elle "yola çıktı"ya basılınca eklenti panelin GERÇEK içeriğini öğrenir
// ("learned") → sonraki siparişlerde ilk o denenir.

const AUTO_KEY = "ysAutoDispatch"; // aç/kapa (varsayılan açık)
const PREFERRED_KEY = "ysDispatchPreferred"; // en son tutan içerik adı
const LEARNED_KEY = "ysDispatchLearned"; // { body, liveId, orderId, at, headerNames }
const METHOD_KEY = "ysDispatchMethod"; // en son tutan gönderme YOLU (v0.7)
const BUTTON_KEY = "ysDispatchButton"; // kasada elle basılan butonun yazısı (v0.7)

// Gönderme yolları (v0.7) — eklenti sırayla dener, ilk tutanda durur; tutan yol
// kaydedilir ve sonraki işlerde ilk o denenir. Böylece tek denemede hangisinin
// çalıştığı ortaya çıkar, her gün yeni sürüm gerekmez.
//   page-exact   → panelin "yola çıktı"da GERÇEKTEN eklediği başlıklarla, sayfadan
//   background   → eklentinin arka planından (tarayıcı çapraz istek engeli yok)
//   page-xhr     → panelin kendi XMLHttpRequest'i ile (bot korumasının eki dahil)
//   page-wrapped → panelin kendi fetch'i ile (bot korumasının eki dahil)
//   page-fetch   → eski yol (v0.5)
//   ui-click     → paneldeki "yola çıktı" butonuna eklenti kendisi tıklar
export const DISPATCH_METHODS = [
  "page-exact",
  "background",
  "page-xhr",
  "page-wrapped",
  "page-fetch",
  "ui-click",
] as const;

const MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 saatten eski istek gönderilmez
const LEASE_MS = 90 * 1000; // eklenti aldıktan sonra cevap bekleme süresi
const MAX_ATTEMPTS = 2; // aynı sipariş için en fazla 2 tur

const BASE = "https://vendor-api-tr.me.restaurant-partners.com/api/1/deliveries";

export type DispatchVariant = { name: string; body: string };

// Tahminler — en olası önce. (Yanıtta yola çıkınca state = "CLOSED" görüldü.)
const GUESSES: DispatchVariant[] = [
  { name: "state-closed", body: JSON.stringify({ state: "CLOSED" }) },
  { name: "state-dispatched", body: JSON.stringify({ state: "DISPATCHED" }) },
  { name: "state-picked-up", body: JSON.stringify({ state: "PICKED_UP" }) },
];

async function getSetting<T>(key: string): Promise<T | undefined> {
  const doc = await SettingModel.findOne({ key }).lean<{ value?: T }>();
  return doc?.value;
}
async function setSetting(key: string, value: unknown) {
  await SettingModel.updateOne({ key }, { $set: { value } }, { upsert: true });
}

export async function isAutoDispatchEnabled(): Promise<boolean> {
  await connectDB();
  return (await getSetting<boolean>(AUTO_KEY)) !== false;
}
export async function setAutoDispatchEnabled(on: boolean) {
  await connectDB();
  await setSetting(AUTO_KEY, on);
}

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.slice(0, n) : undefined);

// Kurye "Yola çıktım" dedi → kuyruğa al (kapalıysa sadece kayıt).
export async function queueDispatch(orderId: string): Promise<void> {
  await connectDB();
  const doc = await YemeksepetiOrderModel.findOne({ orderId })
    .select({ liveId: 1, shortCode: 1, liveState: 1, dispatchedAt: 1, dispatchStatus: 1 })
    .lean();
  if (!doc) return;
  const base = { orderId, liveId: doc.liveId ?? undefined, shortCode: doc.shortCode ?? undefined };

  if (doc.dispatchStatus === "sent") return;
  let skip: string | null = null;
  if (!(await isAutoDispatchEnabled())) skip = "Otomatik gönderim kapalı (Ayarlar)";
  else if (!doc.liveId) skip = "Canlı sipariş kimliği yok (oma_…)";
  else if (doc.dispatchedAt || doc.liveState === "CLOSED") skip = "Yemeksepeti'de zaten yola çıkmış";

  if (skip) {
    await YemeksepetiOrderModel.updateOne({ orderId }, { $set: { dispatchStatus: "skipped" } });
    await YemeksepetiDispatchLogModel.create({ kind: "skipped", ...base, note: skip });
    return;
  }
  await YemeksepetiOrderModel.updateOne(
    { orderId },
    {
      $set: { dispatchStatus: "pending", dispatchRequestedAt: new Date(), dispatchAttempts: 0 },
      $unset: { dispatchLeaseAt: "" },
    },
  );
  await YemeksepetiDispatchLogModel.create({ kind: "queued", ...base, note: "Kurye yola çıktı" });
}

// Öğrenilen gerçek içerik: başka siparişe ait kimlikler yenisiyle değiştirilir.
function learnedVariant(
  learned: { body?: string; liveId?: string; orderId?: string } | undefined,
  liveId: string,
  orderId: string,
): DispatchVariant | null {
  if (!learned?.body) return null;
  let body = learned.body;
  if (learned.liveId) body = body.split(learned.liveId).join(liveId);
  if (learned.orderId) body = body.split(learned.orderId).join(orderId);
  return { name: "learned", body };
}

export type DispatchJob = {
  orderId: string;
  liveId: string;
  shortCode?: string;
  url: string;
  method: "PUT";
  variants: DispatchVariant[];
  methods: string[]; // denenecek yollar, sırayla
  putHeaderNames: string[]; // panelin "yola çıktı"da eklediği başlık ADLARI
  buttonTexts: string[]; // kasada elle basılan butonun yazısı (öğrenildiyse)
};

// Eklenti sorar: gönderilecek iş var mı? Atomik kiralama → iki sekme/bilgisayar
// aynı siparişi iki kez göndermez.
export async function claimDispatchJobs(limit = 3): Promise<DispatchJob[]> {
  await connectDB();
  if (!(await isAutoDispatchEnabled())) return [];
  const now = Date.now();

  // Süresi geçenleri kapat (kayda düşsün, kasada elle basılmalı).
  const expired = await YemeksepetiOrderModel.find({
    dispatchStatus: "pending",
    dispatchRequestedAt: { $lt: new Date(now - MAX_AGE_MS) },
  })
    .select({ orderId: 1, liveId: 1, shortCode: 1 })
    .lean();
  for (const d of expired) {
    await YemeksepetiOrderModel.updateOne({ orderId: d.orderId }, { $set: { dispatchStatus: "failed" } });
    await YemeksepetiDispatchLogModel.create({
      kind: "skipped",
      orderId: d.orderId,
      liveId: d.liveId ?? undefined,
      shortCode: d.shortCode ?? undefined,
      note: "2 saat içinde eklenti almadı (kasada panel kapalı mıydı?)",
    });
  }

  const [preferred, learned, method, button] = await Promise.all([
    getSetting<string>(PREFERRED_KEY),
    getSetting<{ body?: string; liveId?: string; orderId?: string; headerNames?: string[] }>(LEARNED_KEY),
    getSetting<string>(METHOD_KEY),
    getSetting<{ texts?: string[] }>(BUTTON_KEY),
  ]);
  const methods = [...DISPATCH_METHODS].sort((a, b) => (a === method ? -1 : b === method ? 1 : 0));
  const putHeaderNames = Array.isArray(learned?.headerNames) ? learned.headerNames.slice(0, 30) : [];
  const buttonTexts = Array.isArray(button?.texts) ? button.texts.slice(0, 5) : [];

  const jobs: DispatchJob[] = [];
  for (let i = 0; i < limit; i++) {
    const doc = await YemeksepetiOrderModel.findOneAndUpdate(
      {
        dispatchStatus: "pending",
        liveId: { $exists: true },
        dispatchAttempts: { $lt: MAX_ATTEMPTS },
        $or: [
          { dispatchLeaseAt: { $exists: false } },
          { dispatchLeaseAt: { $lt: new Date(now - LEASE_MS) } },
        ],
      },
      { $set: { dispatchLeaseAt: new Date() }, $inc: { dispatchAttempts: 1 } },
      { returnDocument: "after" },
    )
      .select({ orderId: 1, liveId: 1, shortCode: 1, liveState: 1, dispatchedAt: 1 })
      .lean();
    if (!doc?.liveId) break;

    // Arada kasada elle basılmışsa gönderme.
    if (doc.dispatchedAt || doc.liveState === "CLOSED") {
      await YemeksepetiOrderModel.updateOne({ orderId: doc.orderId }, { $set: { dispatchStatus: "skipped" } });
      await YemeksepetiDispatchLogModel.create({
        kind: "skipped",
        orderId: doc.orderId,
        liveId: doc.liveId,
        note: "Kasada elle yola çıktı denmiş — gönderilmedi",
      });
      continue;
    }

    // Gerçek içerik öğrenildiyse yalnız o gönderilir (tahminlere gerek yok).
    const variants: DispatchVariant[] = [];
    const lv = learnedVariant(learned, doc.liveId, doc.orderId);
    if (lv) variants.push(lv);
    else variants.push(...[...GUESSES].sort((a, b) => (a.name === preferred ? -1 : b.name === preferred ? 1 : 0)));

    jobs.push({
      orderId: doc.orderId,
      liveId: doc.liveId,
      shortCode: doc.shortCode ?? undefined,
      url: `${BASE}/${encodeURIComponent(doc.liveId)}/state`,
      method: "PUT",
      variants,
      methods,
      putHeaderNames,
      buttonTexts,
    });
  }
  return jobs;
}

export type AttemptReport = {
  variant?: string;
  body?: string;
  httpStatus?: number;
  responseState?: string;
  info?: string;
  ok?: boolean;
  via?: string;
};

// Eklentinin raporu: denenen içerikler + sonuç.
export async function recordDispatchResult(input: {
  orderId?: string;
  liveId?: string;
  attempts?: AttemptReport[];
  headerNames?: string[];
  error?: string;
  extVersion?: string;
}): Promise<void> {
  const orderId = clip(input.orderId, 100);
  if (!orderId) return;
  await connectDB();
  const order = await YemeksepetiOrderModel.findOne({ orderId }).select({ shortCode: 1, liveId: 1 }).lean();
  if (!order) return;
  const attempts = (Array.isArray(input.attempts) ? input.attempts : []).slice(0, 12);
  const headerNames = (Array.isArray(input.headerNames) ? input.headerNames : [])
    .filter((h): h is string => typeof h === "string")
    .slice(0, 20)
    .map((h) => h.slice(0, 60));
  const base = {
    orderId,
    liveId: order.liveId ?? clip(input.liveId, 100),
    shortCode: order.shortCode ?? undefined,
    method: "PUT",
    url: order.liveId ? `${BASE}/${order.liveId}/state` : undefined,
    headerNames,
    extVersion: clip(input.extVersion, 20),
  };

  if (!attempts.length) {
    await YemeksepetiDispatchLogModel.create({
      kind: "attempt",
      ...base,
      ok: false,
      note: clip(input.error, 500) ?? "Eklenti hiçbir içerik deneyemedi",
    });
  }
  for (const a of attempts) {
    await YemeksepetiDispatchLogModel.create({
      kind: "attempt",
      ...base,
      ok: a.ok === true,
      requestBody: clip(a.body, 2000),
      httpStatus: typeof a.httpStatus === "number" ? a.httpStatus : undefined,
      responseState: clip(a.responseState, 60),
      responseInfo: clip(a.info, 500),
      note: clip(a.variant, 60),
      via: clip(a.via, 20),
    });
  }

  const win = attempts.find((a) => a.ok === true);
  if (win) {
    await YemeksepetiOrderModel.updateOne(
      { orderId },
      { $set: { dispatchStatus: "sent", dispatchVariant: clip(win.variant, 60) }, $unset: { dispatchLeaseAt: "" } },
    );
    if (win.variant && win.variant !== "learned") await setSetting(PREFERRED_KEY, win.variant);
    if (win.via && (DISPATCH_METHODS as readonly string[]).includes(win.via)) await setSetting(METHOD_KEY, win.via);
  } else {
    // Bir tur daha hakkı varsa pending kalır (kiralama süresi dolunca tekrar alınır).
    const doc = await YemeksepetiOrderModel.findOne({ orderId }).select({ dispatchAttempts: 1 }).lean();
    const done = (doc?.dispatchAttempts ?? 0) >= MAX_ATTEMPTS;
    await YemeksepetiOrderModel.updateOne(
      { orderId },
      done ? { $set: { dispatchStatus: "failed" }, $unset: { dispatchLeaseAt: "" } } : { $unset: { dispatchLeaseAt: "" } },
    );
  }
}

// Kasada elle basıldı: panelin gerçekten gönderdiği içerik (anahtarsız).
export async function recordLearnedRequest(input: {
  url?: string;
  method?: string;
  requestBody?: string;
  httpStatus?: number;
  responseState?: string;
  headerNames?: string[];
  putHeaderNames?: string[];
  clickTexts?: string[];
}): Promise<void> {
  await connectDB();
  const url = clip(input.url, 500)?.split("?")[0];
  const names = (v: unknown, n: number, len: number) =>
    (Array.isArray(v) ? v : [])
      .filter((h): h is string => typeof h === "string" && h.length > 0)
      .slice(0, n)
      .map((h) => h.slice(0, len));
  const putHeaderNames = names(input.putHeaderNames, 30, 60);
  const clickTexts = names(input.clickTexts, 3, 40);
  const liveId = url?.match(/deliveries\/(oma_[^/]+)/)?.[1];
  const order = liveId
    ? await YemeksepetiOrderModel.findOne({ liveId }).select({ orderId: 1, shortCode: 1 }).lean()
    : null;
  const body = clip(input.requestBody, 2000);
  const state = clip(input.responseState, 60);

  await YemeksepetiDispatchLogModel.create({
    kind: "learned",
    orderId: order?.orderId,
    liveId,
    shortCode: order?.shortCode ?? undefined,
    method: clip(input.method, 10),
    url,
    requestBody: body,
    httpStatus: typeof input.httpStatus === "number" ? input.httpStatus : undefined,
    responseState: state,
    headerNames: putHeaderNames.length ? putHeaderNames : names(input.headerNames, 20, 60),
    clickTexts: clickTexts.length ? clickTexts : undefined,
    note:
      state === "CLOSED"
        ? "Kasada elle 'yola çıktı' — gerçek içerik öğrenildi"
        : `Kasada elle durum değişikliği (${state ?? "?"})`,
  });

  // Yalnız gerçek "yola çıktı" (yanıt CLOSED, başarılı) öğrenilir.
  if (state === "CLOSED" && body && (input.httpStatus ?? 0) < 300) {
    await setSetting(LEARNED_KEY, {
      body,
      liveId,
      orderId: order?.orderId,
      at: new Date(),
      ...(putHeaderNames.length ? { headerNames: putHeaderNames } : {}),
    });
    // Eklentinin kendi tıklaması (ui-click) da buraya düşer; yazı aynı olduğu için zararsız.
    if (clickTexts.length) await setSetting(BUTTON_KEY, { texts: clickTexts, at: new Date() });
  }
}

export type DispatchLogRow = {
  id: string;
  at: string;
  kind: string;
  shortCode?: string;
  orderId?: string;
  ok?: boolean;
  requestBody?: string;
  httpStatus?: number;
  responseState?: string;
  responseInfo?: string;
  headerNames?: string[];
  note?: string;
  url?: string;
  method?: string;
  via?: string;
  extVersion?: string;
  clickTexts?: string[];
};

export async function listDispatchLogs(limit = 60): Promise<DispatchLogRow[]> {
  await connectDB();
  const rows = await YemeksepetiDispatchLogModel.find().sort({ createdAt: -1 }).limit(limit).lean();
  return rows.map((r) => ({
    id: String(r._id),
    at: (r.createdAt ?? new Date()).toISOString(),
    kind: r.kind,
    shortCode: r.shortCode ?? undefined,
    orderId: r.orderId ?? undefined,
    ok: r.ok ?? undefined,
    requestBody: r.requestBody ?? undefined,
    httpStatus: r.httpStatus ?? undefined,
    responseState: r.responseState ?? undefined,
    responseInfo: r.responseInfo ?? undefined,
    headerNames: r.headerNames ?? undefined,
    note: r.note ?? undefined,
    url: r.url ?? undefined,
    method: r.method ?? undefined,
    via: r.via ?? undefined,
    extVersion: r.extVersion ?? undefined,
    clickTexts: r.clickTexts?.length ? r.clickTexts : undefined,
  }));
}
