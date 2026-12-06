import { connectDB } from "@/lib/mongodb";
import SettingModel from "@/models/Setting";
import YemeksepetiOrderModel from "@/models/YemeksepetiOrder";
import YemeksepetiDispatchLogModel from "@/models/YemeksepetiDispatchLog";
import { queueYemeksepetiReceipts } from "@/lib/printAgent/agent";

// Otomatik "yola çıktı": kurye bizde "Yola çıktım" deyince sipariş kuyruğa
// girer; kasadaki eklenti kuyruğu alır ve Yemeksepeti panelinin kendi
// oturumuyla PUT …/deliveries/{oma_id}/state gönderir.
//
// Canlıda doğrulandı (2026-11-29, eklenti v0.7, #356–#363): içerik
// {"state":"CLOSED"}, tutan yol "background" (eklentinin arka planından).
// Diğer yollar yalnız yedek olarak sırada durur. Her deneme
// YemeksepetiDispatchLog'a yazılır. Kasada elle "yola çıktı"ya basılırsa
// eklenti panelin gerçek içeriğini yine öğrenir ("learned") ve o kullanılır.

const AUTO_KEY = "ysAutoDispatch"; // aç/kapa (varsayılan açık)
// Otomatik kabul: { on, minutes (0 = Yemeksepeti'nin önerdiği süre), since }
const ACCEPT_KEY = "ysAutoAccept";
const LEARNED_KEY = "ysDispatchLearned"; // { body, liveId, orderId, at, headerNames }
const METHOD_KEY = "ysDispatchMethod"; // en son tutan gönderme YOLU (v0.7)
const BUTTON_KEY = "ysDispatchButton"; // kasada elle basılan butonun yazısı (v0.7)

// Gönderme yolları — eklenti sırayla dener, ilk tutanda durur; tutan yol
// Setting'e yazılır ve sonraki işlerde ilk o denenir.
//   background   → eklentinin arka planından — CANLIDA TUTAN YOL (varsayılan ilk)
//   page-exact   → panelin "yola çıktı"da eklediği başlıklarla, sayfadan
//   page-xhr     → panelin kendi XMLHttpRequest'i ile
//   page-wrapped → panelin kendi fetch'i ile
//   page-fetch   → eski yol (v0.5)
//   ui-click     → paneldeki "yola çıktı" butonuna eklenti kendisi tıklar
// Sayfadan yolların hepsi v0.5–v0.7'de "Failed to fetch" ile düştü; yedekte duruyorlar.
export const DISPATCH_METHODS = [
  "background",
  "page-exact",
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

// Doğrulanmış içerik (elle basışta panel de bunu gönderiyor, 200 + CLOSED).
// Öğrenilen içerik yoksa (ör. yeni kurulum) bu gönderilir.
const DEFAULT_VARIANT: DispatchVariant = { name: "state-closed", body: JSON.stringify({ state: "CLOSED" }) };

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

// ─── Otomatik kabul ──────────────────────────────────────────────────────────
// Kasada elle kabulde panel PUT …/state {"state":"ACCEPTED","deliveryTime":N}
// gönderiyor (kayıtlardan). N = Yemeksepeti'nin önerdiği teslim saati − şimdi
// (promisedTime; 11 siparişin 9'unda birebir). Aynı kuyruk + "background" yolu
// kullanılır — ui-click gibi yedek yollar KULLANILMAZ (yanlış butona basmasın).
// Kabul edilince eklenti ACCEPTED'ı yakalar → kasa fişi + istasyon fişi basılır.

export const ACCEPT_MINUTE_CHOICES = [0, 30, 40, 50, 60] as const; // 0 = öneri
const ACCEPT_MAX_AGE_MS = 8 * 60 * 1000; // bundan eski yeni sipariş kabul edilmez
const ACCEPT_FALLBACK_MIN = 40; // öneri yoksa

export type AutoAcceptConfig = { on: boolean; minutes: number; since?: string };

export async function readAutoAccept(): Promise<AutoAcceptConfig> {
  await connectDB();
  const v = await getSetting<Partial<AutoAcceptConfig>>(ACCEPT_KEY);
  return { on: v?.on === true, minutes: typeof v?.minutes === "number" ? v.minutes : 0, since: v?.since };
}

export async function writeAutoAccept(patch: { on?: boolean; minutes?: number }): Promise<void> {
  const cur = await readAutoAccept();
  const next: AutoAcceptConfig = { ...cur };
  if (typeof patch.on === "boolean") {
    next.on = patch.on;
    // Yeni açıldıysa öncesinde gelmiş siparişler kabul edilmesin.
    if (patch.on && !cur.on) next.since = new Date().toISOString();
  }
  if (typeof patch.minutes === "number" && (ACCEPT_MINUTE_CHOICES as readonly number[]).includes(patch.minutes)) {
    next.minutes = patch.minutes;
  }
  await setSetting(ACCEPT_KEY, next);
}

function acceptMinutes(cfg: AutoAcceptConfig, promisedAt?: Date | null): number {
  if (cfg.minutes > 0) return cfg.minutes;
  if (promisedAt) {
    const m = Math.round((new Date(promisedAt).getTime() - Date.now()) / 60_000);
    if (m >= 10 && m <= 120) return m;
  }
  return ACCEPT_FALLBACK_MIN;
}

// Eklenti yeni (NEW) canlı sipariş gönderdi → kabul kuyruğuna (bir kez).
export async function queueAccepts(orderIds: string[]): Promise<void> {
  if (!orderIds.length) return;
  const cfg = await readAutoAccept();
  if (!cfg.on) return;
  const since = Math.max(cfg.since ? new Date(cfg.since).getTime() : 0, Date.now() - ACCEPT_MAX_AGE_MS);
  const docs = await YemeksepetiOrderModel.find({
    orderId: { $in: orderIds },
    liveState: "NEW",
    liveId: { $exists: true },
    acceptStatus: { $exists: false },
    placedAt: { $gte: new Date(since) },
  })
    .select({ orderId: 1, liveId: 1, shortCode: 1, preorder: 1 })
    .lean();
  for (const d of docs) {
    if (d.preorder) continue; // ileri tarihli sipariş → kasada elle
    const r = await YemeksepetiOrderModel.updateOne(
      { orderId: d.orderId, acceptStatus: { $exists: false } },
      { $set: { acceptStatus: "pending", acceptRequestedAt: new Date(), acceptAttempts: 0 } },
    );
    if (r.modifiedCount) {
      await YemeksepetiDispatchLogModel.create({
        kind: "queued",
        orderId: d.orderId,
        liveId: d.liveId ?? undefined,
        shortCode: d.shortCode ?? undefined,
        note: "Otomatik kabul sırada",
      });
    }
  }
}

async function claimAcceptJobs(limit: number): Promise<DispatchJob[]> {
  const cfg = await readAutoAccept();
  if (!cfg.on) return [];
  const now = Date.now();
  // İki hakkı da bitmiş ama sonucu hiç gelmemiş (eklentiye cevap ulaşmadı)
  // kabuller "pending"de sonsuza dek takılı kalıyordu, kayıtta da görünmüyordu.
  const stuck = await YemeksepetiOrderModel.find({
    acceptStatus: "pending",
    acceptAttempts: { $gte: MAX_ATTEMPTS },
    acceptLeaseAt: { $lt: new Date(now - LEASE_MS) },
  })
    .select({ orderId: 1, liveId: 1, shortCode: 1 })
    .lean();
  for (const d of stuck) {
    const r = await YemeksepetiOrderModel.updateOne(
      { orderId: d.orderId, acceptStatus: "pending" },
      { $set: { acceptStatus: "failed" }, $unset: { acceptLeaseAt: "" } },
    );
    if (r.modifiedCount) {
      await YemeksepetiDispatchLogModel.create({
        kind: "skipped",
        orderId: d.orderId,
        liveId: d.liveId ?? undefined,
        shortCode: d.shortCode ?? undefined,
        note: "Kabul: eklentiden sonuç gelmedi (2 deneme) — kasada elle kabul edin",
      });
    }
  }
  const jobs: DispatchJob[] = [];
  for (let i = 0; i < limit; i++) {
    const doc = await YemeksepetiOrderModel.findOneAndUpdate(
      {
        acceptStatus: "pending",
        liveId: { $exists: true },
        acceptAttempts: { $lt: MAX_ATTEMPTS },
        $or: [{ acceptLeaseAt: { $exists: false } }, { acceptLeaseAt: { $lt: new Date(now - LEASE_MS) } }],
      },
      { $set: { acceptLeaseAt: new Date() }, $inc: { acceptAttempts: 1 } },
      { returnDocument: "after" },
    )
      .select({
        orderId: 1,
        liveId: 1,
        shortCode: 1,
        liveState: 1,
        promisedAt: 1,
        acceptRequestedAt: 1,
        acceptSends: 1,
        acceptReports: 1,
      })
      .lean();
    if (!doc?.liveId) break;

    // Önceki gönderimin sonucu hiç gelmedi ama sipariş kabul edilmiş görünüyor
    // → kabul bizimki; "atlandı" deyip fişi kaybetme.
    if (doc.liveState === "ACCEPTED" && (doc.acceptReports ?? 0) < (doc.acceptSends ?? 0)) {
      await markAcceptedByUs(doc.orderId);
      await YemeksepetiDispatchLogModel.create({
        kind: "attempt",
        orderId: doc.orderId,
        liveId: doc.liveId,
        shortCode: doc.shortCode ?? undefined,
        ok: true,
        note: "Otomatik kabul tuttu (eklentinin sonuç haberi gelmedi) — fiş basılıyor",
      });
      continue;
    }

    const stale = !doc.acceptRequestedAt || now - new Date(doc.acceptRequestedAt).getTime() > ACCEPT_MAX_AGE_MS;
    if (doc.liveState !== "NEW" || stale) {
      await YemeksepetiOrderModel.updateOne(
        { orderId: doc.orderId },
        { $set: { acceptStatus: doc.liveState !== "NEW" ? "skipped" : "failed" }, $unset: { acceptLeaseAt: "" } },
      );
      await YemeksepetiDispatchLogModel.create({
        kind: "skipped",
        orderId: doc.orderId,
        liveId: doc.liveId,
        shortCode: doc.shortCode ?? undefined,
        note:
          doc.liveState !== "NEW"
            ? `Kabul gönderilmedi — sipariş zaten ${doc.liveState ?? "?"}`
            : "Kabul gönderilemedi (eklenti zamanında almadı) — kasada elle kabul edin",
      });
      continue;
    }

    const minutes = acceptMinutes(cfg, doc.promisedAt);
    await YemeksepetiOrderModel.updateOne(
      { orderId: doc.orderId },
      { $set: { acceptMinutes: minutes }, $inc: { acceptSends: 1 } },
    );
    jobs.push({
      orderId: doc.orderId,
      liveId: doc.liveId,
      shortCode: doc.shortCode ?? undefined,
      url: `${BASE}/${encodeURIComponent(doc.liveId)}/state`,
      method: "PUT",
      variants: [{ name: "accept", body: JSON.stringify({ state: "ACCEPTED", deliveryTime: minutes }) }],
      methods: ["background"],
      putHeaderNames: [],
      buttonTexts: [],
    });
  }
  return jobs;
}

// Eklenti başarıyı "CLOSED"a göre ölçer → kabulde sonucu burada yeniden değerlendir.
async function recordAcceptResult(
  orderId: string,
  attempts: AttemptReport[],
  base: Record<string, unknown>,
  error?: string,
): Promise<void> {
  const judged = attempts.map((a) => {
    const ok2xx = typeof a.httpStatus === "number" && a.httpStatus >= 200 && a.httpStatus < 300;
    return { ...a, ok: ok2xx && (!a.responseState || a.responseState === "ACCEPTED") };
  });
  if (!judged.length) {
    await YemeksepetiDispatchLogModel.create({
      kind: "attempt",
      ...base,
      ok: false,
      note: clip(error, 500) ?? "Kabul: eklenti gönderemedi",
    });
  }
  for (const a of judged) {
    await YemeksepetiDispatchLogModel.create({
      kind: "attempt",
      ...base,
      ok: a.ok,
      requestBody: clip(a.body, 2000),
      httpStatus: typeof a.httpStatus === "number" ? a.httpStatus : undefined,
      responseState: clip(a.responseState, 60),
      responseInfo: a.ok ? undefined : clip(a.info, 500),
      note: "Otomatik kabul",
      via: clip(a.via, 20),
    });
  }
  await YemeksepetiOrderModel.updateOne({ orderId }, { $inc: { acceptReports: 1 } });
  if (judged.some((a) => a.ok)) {
    // Kabul tuttu → fiş hemen (panelin yenilenmesini beklemeden).
    await markAcceptedByUs(orderId);
    return;
  }
  const doc = await YemeksepetiOrderModel.findOne({ orderId }).select({ acceptAttempts: 1 }).lean();
  const done = (doc?.acceptAttempts ?? 0) >= MAX_ATTEMPTS;
  // Arada "kabul tuttu" sayıldıysa (sonuç geç geldi) üzerine yazma.
  await YemeksepetiOrderModel.updateOne(
    { orderId, acceptStatus: { $ne: "sent" } },
    done ? { $set: { acceptStatus: "failed" }, $unset: { acceptLeaseAt: "" } } : { $unset: { acceptLeaseAt: "" } },
  );
}

async function markAcceptedByUs(orderId: string): Promise<void> {
  await YemeksepetiOrderModel.updateOne(
    { orderId },
    { $set: { acceptStatus: "sent" }, $unset: { acceptLeaseAt: "" } },
  );
  await queueYemeksepetiReceipts([orderId]).catch((err) => console.error("[ys receipt]", err));
}

// Panel yenilendi, sipariş ACCEPTED görünüyor ama bizim gönderimimizin sonucu
// henüz/hiç gelmedi (eklenti haberi kayboldu, sayfa yenilendi, ağ koptu…).
// Bu durumda kabul bizden: "sent" say → kasa fişi basılsın. Gönderimi olmayan
// (kasada elle kabul edilen) siparişe dokunmaz.
export async function settleUnreportedAccepts(orderIds: string[]): Promise<void> {
  if (!orderIds.length) return;
  await YemeksepetiOrderModel.updateMany(
    {
      orderId: { $in: orderIds },
      liveState: "ACCEPTED",
      acceptStatus: { $in: ["pending", "failed"] },
      $expr: { $lt: [{ $ifNull: ["$acceptReports", 0] }, { $ifNull: ["$acceptSends", 0] }] },
    },
    { $set: { acceptStatus: "sent" }, $unset: { acceptLeaseAt: "" } },
  );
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
  // Kabul önce (yeni sipariş bekletilmesin), sonra "yola çıktı".
  const acceptJobs = await claimAcceptJobs(limit);
  if (!(await isAutoDispatchEnabled())) return acceptJobs;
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

  const [learned, method, button] = await Promise.all([
    getSetting<{ body?: string; liveId?: string; orderId?: string; headerNames?: string[] }>(LEARNED_KEY),
    getSetting<string>(METHOD_KEY),
    getSetting<{ texts?: string[] }>(BUTTON_KEY),
  ]);
  // Kayıtlı tutan yol ilk; yoksa (yeni kurulum) DISPATCH_METHODS sırası → background ilk.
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

    // Tek içerik gönderilir: öğrenilen (varsa) ya da doğrulanmış varsayılan.
    const variants: DispatchVariant[] = [learnedVariant(learned, doc.liveId, doc.orderId) ?? DEFAULT_VARIANT];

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
  return [...acceptJobs, ...jobs];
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
  const order = await YemeksepetiOrderModel.findOne({ orderId }).select({ shortCode: 1, liveId: 1, acceptStatus: 1, acceptLeaseAt: 1 }).lean();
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

  // Kabul işi mi? (içerikte ACCEPTED ya da sipariş kabul için kiralanmış)
  const isAccept =
    attempts.some((a) => a.variant === "accept" || /"ACCEPTED"/.test(a.body ?? "")) ||
    (!attempts.length && order.acceptStatus === "pending" && !!order.acceptLeaseAt);
  if (isAccept) {
    await recordAcceptResult(orderId, attempts, base, input.error);
    return;
  }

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
