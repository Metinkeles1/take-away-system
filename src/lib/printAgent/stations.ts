import "server-only";

// Mutfak istasyonu fişleri (bkz. stationTypes.ts). Siparişin ürünleri
// kategorisine göre istasyonlara bölünür; her istasyon için bir fiş, o
// istasyonun bilgisayarına + yazıcısına hedeflenmiş olarak kasa programının
// kuyruğuna (TrendyolAutoJob, kind "station") girer. Anahtar
// "<sipariş>:st:<istasyon>" unique → aynı sipariş aynı istasyona bir kez basılır.
//
// Kategori: panel siparişinde ürünün kendi kategorisi. Trendyol / Yemeksepeti
// ürünlerinde kategori yok → ad menüdeki ürünlerle eşleştirilir (tam ad, sonra
// "içinde geçen" en uzun ürün adı, sonra kategori adı: "… Pide" → pide, en son
// menüde bu adla başlayan ürünler: "Pizza" → "Pizza Küçük / Orta / Büyük").
// Hiç eşleşmeyen ürün yedek istasyona "(?)" işaretiyle düşer.

import { connectDB } from "@/lib/mongodb";
import SettingModel from "@/models/Setting";
import ProductModel from "@/models/Product";
import OrderModel from "@/models/Order";
import YemeksepetiOrderModel from "@/models/YemeksepetiOrder";
import TrendyolAutoJobModel from "@/models/TrendyolAutoJob";
import { listTrendyolPackages, type TrendyolPackage } from "@/lib/integrations/trendyol/client";
import { mapTrendyolPackageToOrder } from "@/lib/integrations/trendyol/courierMap";
import { isYsCancelled, ysDocToOrder, type YsOrderDoc } from "@/lib/yemeksepeti/toOrder";
import { getMenuCategories } from "@/actions/menuCategories";
import { notifyPrintAgents } from "@/lib/pusher/server";
import type { OrderItem } from "@/types";
import {
  buildStationTestTicket,
  buildStationTicket,
  type StationTicketItem,
  type StationTicketOrder,
} from "./receipt";
import { contentParts, countedName, trendyolLineDetails } from "./lineDetails";
import { buildStationChangeTicket, diffStationItems } from "./changeTicket";
import type { TallyItem } from "./backlog";
import { defaultStationConfig, type PrintStation, type PrintStationConfig } from "./stationTypes";

const KEY = "printStations";
// Platform siparişi bundan eskiyse bölünmez (özellik yeni açılınca eskiler basılmasın).
const LOOKBACK_MS = 45 * 60_000;

export async function readStationConfig(): Promise<PrintStationConfig> {
  await connectDB();
  const doc = await SettingModel.findOne({ key: KEY }).lean<{ value?: Partial<PrintStationConfig> }>();
  const d = defaultStationConfig();
  const v = doc?.value;
  if (!v) return d;
  return {
    ...d,
    ...v,
    stations: Array.isArray(v.stations)
      ? (v.stations as PrintStation[]).map((s) => ({
          ...s,
          products: Array.isArray(s.products) ? s.products : [],
        }))
      : d.stations,
  };
}

export async function writeStationConfig(cfg: PrintStationConfig): Promise<void> {
  await connectDB();
  await SettingModel.updateOne({ key: KEY }, { $set: { value: cfg } }, { upsert: true });
}

export function stationsActive(cfg: PrintStationConfig): boolean {
  return cfg.enabled && cfg.stations.some((s) => s.deviceId);
}

// ─── Platform ürün adı → menü kategorisi ────────────────────────────────────

const norm = (s: string) => s.toLocaleLowerCase("tr").replace(/[^0-9a-zçğıöşü]/g, "");

// Eşleşen menü kategorisi + (ürünün kendisi bulunduysa) ürün id'si.
// name: menüdeki ürün adı → bekleyen sayımında Trendyol/YS adları menü adında birleşir.
type Match = { category: string; productId: string | null; name: string | null };
type Matcher = (name: string) => Match | null;
let matcherCache: { at: number; fn: Matcher } | null = null;

async function catalogMatcher(): Promise<Matcher> {
  if (matcherCache && Date.now() - matcherCache.at < 60_000) return matcherCache.fn;
  await connectDB();
  const [products, categories] = await Promise.all([
    ProductModel.find({}, { id: 1, name: 1, category: 1 }).lean<{ id: string; name: string; category: string }[]>(),
    getMenuCategories().catch(() => []),
  ]);
  const exact = new Map<string, Match>();
  const partial: { n: string; m: Match }[] = [];
  for (const p of products) {
    const n = norm(p.name ?? "");
    if (!n) continue;
    const m: Match = { category: p.category, productId: p.id ?? null, name: p.name ?? null };
    if (!exact.has(n)) exact.set(n, m);
    if (n.length >= 4) partial.push({ n, m });
  }
  partial.sort((a, b) => b.n.length - a.n.length);
  const catKeys = categories
    .flatMap((c) => [norm(c.label), norm(c.value)].map((n) => ({ n, value: c.value })))
    .filter((c) => c.n.length >= 3)
    .sort((a, b) => b.n.length - a.n.length);

  const catMatch = (value?: string): Match | null => (value ? { category: value, productId: null, name: null } : null);
  // Platformda kısa ad, menüde boy boy ürün: "Pizza" → "Pizza Küçük", "Pizza Orta"…
  // Hangi boy olduğu bilinmez → yalnız kategori alınır, o da hepsinde aynıysa.
  // Yoksa pizza hiç eşleşmeyip fırın fişinden düşüyordu (13.12 #11937793643).
  const prefixMatch = (n: string): Match | null => {
    const hits = partial.filter((p) => n.length >= 4 && p.n.startsWith(n));
    const category = hits[0]?.m.category;
    return hits.every((h) => h.m.category === category) ? catMatch(category) : null;
  };
  const one = (raw: string): Match | null => {
    const n = norm(raw);
    if (!n) return null;
    return (
      exact.get(n) ??
      partial.find((p) => n.includes(p.n))?.m ??
      catMatch(catKeys.find((c) => n.includes(c.n))?.value) ??
      prefixMatch(n)
    );
  };
  // "Kıymalı Pide + ayran (270ml)" gibi set ürünlerde asıl ürün "+"dan önceki
  // kısımdır: önce onu eşleştir. Yoksa tam ad "Ayran"a takılıp içecek sayılıyor
  // ve pide fırına hiç gitmiyordu (10.12 #11927843584).
  const fn: Matcher = (name) => {
    const main = name.split("+")[0];
    return (main !== name ? one(main) : null) ?? one(name);
  };
  matcherCache = { at: Date.now(), fn };
  return fn;
}

// ─── Bölme + kuyruk ─────────────────────────────────────────────────────────

// category: null = bilinmiyor (menüde bulunamadı) → yedek istasyon.
// productId: tek tek ürüne atanmış istasyon varsa kategoriden önce gelir.
// tally: bekleyen sayımına giren ad + adet.
type RoutedItem = { category: string | null; productId: string | null; ticket: StationTicketItem; tally: TallyItem };

function stationFinder(cfg: PrintStationConfig) {
  const stationOf = new Map<string, string>();
  for (const s of cfg.stations) for (const c of s.categories) stationOf.set(c, s.id);
  const productStation = new Map<string, string>();
  for (const s of cfg.stations) for (const p of s.products ?? []) productStation.set(p, s.id);
  return (it: { category: string | null; productId: string | null }): string | undefined =>
    (it.productId ? productStation.get(it.productId) : undefined) ??
    (it.category === null ? cfg.fallbackStationId || undefined : stationOf.get(it.category));
}

function splitByStation(cfg: PrintStationConfig, items: RoutedItem[]) {
  const stationFor = stationFinder(cfg);
  const byStation = new Map<string, StationTicketItem[]>();
  const tallyOf = new Map<string, TallyItem[]>();
  for (const it of items) {
    const sid = stationFor(it);
    if (!sid) continue; // istasyonu olmayan kategori (içecek, tatlı…) → yalnız kasa fişi
    const ticket = it.category === null ? { ...it.ticket, unmatched: true } : it.ticket;
    byStation.set(sid, [...(byStation.get(sid) ?? []), ticket]);
    tallyOf.set(sid, [...(tallyOf.get(sid) ?? []), it.tally]);
  }
  return { byStation, tallyOf };
}

// Siparişte ürünü olan diğer istasyonlar ("OCAKBAŞI İLE BİRLİKTE").
function otherStations(cfg: PrintStationConfig, sid: string, byStation: Map<string, StationTicketItem[]>) {
  return cfg.stations
    .filter((o) => o.id !== sid && (byStation.get(o.id)?.length ?? 0) > 0)
    .map((o) => ({ name: o.name, items: byStation.get(o.id)! }));
}

async function queueStationTickets(
  cfg: PrintStationConfig,
  key: string,
  ref: string, // sayım için sipariş kimliği (yeniden basımda aynı kalır)
  order: StationTicketOrder,
  items: RoutedItem[],
): Promise<number> {
  const { byStation, tallyOf } = splitByStation(cfg, items);

  let queued = 0;
  let inserted = 0; // gerçekten yeni eklenen (zaten kuyruktaysa dürtme → döngü olmasın)
  for (const s of cfg.stations) {
    const own = byStation.get(s.id);
    if (!own?.length || !s.deviceId) continue;
    const others = otherStations(cfg, s.id, byStation);
    // Kasa programı her yoklamada aynı paketleri yeniden verir: zaten
    // kuyruktaysa sayım sorgularını hiç çalıştırma.
    if (await TrendyolAutoJobModel.exists({ packageId: `${key}:st:${s.id}` })) {
      queued++;
      continue;
    }
    const tally = tallyOf.get(s.id) ?? [];
    try {
      const r = await TrendyolAutoJobModel.updateOne(
        { packageId: `${key}:st:${s.id}` },
        {
          $setOnInsert: {
            kind: "station",
            orderNumber: order.number,
            accountName: `${s.name} · ${order.source}`,
            targetDevice: s.deviceId,
            printerName: s.printerName,
            printQueuedAt: new Date(),
            receipt: buildStationTicket(s.name, order, own, others),
            tally: { station: s.id, channel: "paket", ref, items: tally },
          },
        },
        { upsert: true },
      );
      queued++;
      if (r.upsertedCount) inserted++;
    } catch (err) {
      // Aynı anda iki istek: unique hatası = zaten kuyrukta.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }
  if (inserted > 0) await notifyPrintAgents();
  return queued;
}

function recentEnough(cfg: PrintStationConfig, at: Date): boolean {
  const since = Math.max(new Date(cfg.enabledAt).getTime(), Date.now() - LOOKBACK_MS);
  return at.getTime() >= since;
}

function panelItem(
  it: OrderItem,
  m: { category: string | null; productId: string | null; name?: string | null },
): RoutedItem {
  const portion = it.portion && it.portion.size !== "full" ? ` (${it.portion.label})` : "";
  return {
    category: m.category,
    productId: m.productId,
    tally: { n: `${m.name ?? it.product?.name ?? "Ürün"}${portion}`, q: Number(it.quantity ?? 1) },
    ticket: {
      qty: String(it.quantity ?? 1),
      name: `${it.product?.name ?? "Ürün"}${portion}`,
      details: (it.options ?? []).filter(Boolean),
      removed: [],
      note: it.note?.trim() || undefined,
    },
  };
}

// Panelden girilen sipariş ("Tamamla + Yazdır"). reprint=true: sipariş detayındaki
// "Mutfağa Gönder" — daha önce basılmış olsa da yeniden basar (yeni anahtar).
export async function queueOrderStations(orderId: string, reprint = false): Promise<number> {
  const cfg = await readStationConfig();
  if (!stationsActive(cfg)) return 0;
  await connectDB();
  const doc = await OrderModel.findOne({ id: orderId })
    .select("orderNumber items notes createdAt")
    .lean<{ orderNumber: number; items: OrderItem[]; notes?: string; createdAt?: Date }>();
  if (!doc) return 0;
  return queueStationTickets(
    cfg,
    reprint ? `order-${orderId}-r${Date.now()}` : `order-${orderId}`,
    `order:${orderId}`,
    { source: "PANEL", number: String(doc.orderNumber), createdAt: doc.createdAt ?? new Date(), notes: doc.notes },
    routePanelItems(doc.items),
  );
}

const routePanelItems = (items?: OrderItem[]): RoutedItem[] =>
  (items ?? []).map((it) =>
    panelItem(it, { category: it.product?.category ?? null, productId: it.product?.id ?? null }),
  );

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Eski siparişte sonradan yapılan düzeltme (muhasebe vb.) mutfağa fiş bastırmasın.
const EDIT_LOOKBACK_MS = 12 * 60 * 60_000;

export interface EditedOrder {
  orderNumber: number;
  status: string;
  items: OrderItem[];
  notes?: string;
  createdAt?: Date;
}

// Panel siparişi düzenlendi: istasyonun ürünleri (ya da müşteri notu) değiştiyse
// o istasyona değişiklik fişi basılır; değişmediyse hiçbir şey basılmaz.
export async function queueOrderEditStations(
  orderId: string,
  before: EditedOrder,
  after: { items: OrderItem[]; notes?: string },
): Promise<void> {
  // Yola çıkmış / teslim / iptal siparişte mutfağın yapacağı bir şey yok.
  if (before.status !== "pending" && before.status !== "preparing") return;
  const createdAt = before.createdAt ?? new Date();
  if (Date.now() - createdAt.getTime() > EDIT_LOOKBACK_MS) return;
  const cfg = await readStationConfig();
  if (!stationsActive(cfg)) return;

  const old = splitByStation(cfg, routePanelItems(before.items)).byStation;
  const { byStation, tallyOf } = splitByStation(cfg, routePanelItems(after.items));
  const notes = after.notes?.trim() || undefined;
  const notesChanged = (before.notes?.trim() || undefined) !== notes;
  const order: StationTicketOrder = { source: "PANEL", number: String(before.orderNumber), createdAt, notes };
  const stamp = Date.now();

  let queued = 0;
  for (const s of cfg.stations) {
    if (!s.deviceId) continue;
    const had = old.get(s.id) ?? [];
    const now = byStation.get(s.id) ?? [];
    const diff = diffStationItems(had, now);
    const itemsChanged = diff.added.length > 0 || diff.removed.length > 0;
    if (!itemsChanged && !(notesChanged && now.length)) continue;
    // Ürünü vardı ama fişi hiç gönderilmedi (yazdırmadan kaydedilmiş) → istasyon
    // bu siparişi bilmiyor, "değişti" fişi kafa karıştırır.
    const known = await TrendyolAutoJobModel.exists({
      packageId: { $regex: `^order-${escapeRe(orderId)}(-[re]\\d+)?:st:${escapeRe(s.id)}$` },
    });
    if (had.length && !known) continue;

    const others = otherStations(cfg, s.id, byStation);
    await TrendyolAutoJobModel.create({
      packageId: `order-${orderId}-e${stamp}:st:${s.id}`,
      kind: "station",
      orderNumber: order.number,
      accountName: `${s.name} · PANEL${known ? " DEĞİŞİKLİK" : ""}`,
      targetDevice: s.deviceId,
      printerName: s.printerName,
      printQueuedAt: new Date(),
      // İstasyona ilk kez ürün düştüyse (önce yalnız kebaptı) normal fiş.
      receipt: known
        ? buildStationChangeTicket(s.name, order, now, others, diff, notesChanged)
        : buildStationTicket(s.name, order, now, others),
      tally: { station: s.id, channel: "paket", ref: `order:${orderId}`, items: tallyOf.get(s.id) ?? [] },
    });
    queued++;
  }
  if (queued > 0) await notifyPrintAgents();
}

// ─── İptal ──────────────────────────────────────────────────────────────────

// Platform iptalinde: fırın fişi bundan eskiyse ürün çoktan çıkmıştır, basılmaz.
const CANCEL_LOOKBACK_MS = 3 * 60 * 60_000;

// Sipariş iptal edildi → fişi gitmiş istasyonlara "İPTAL - YAPMAYIN" fişi.
// Fişi hiç gitmemiş istasyona basılmaz. cancelKey unique → bir kez basılır.
async function queueCancelTickets(
  cfg: PrintStationConfig,
  key: string, // siparişin istasyon fişi anahtarı: "order-…" · "ty-…" · "ys-…"
  cancelKey: string,
  ref: string,
  order: StationTicketOrder,
  items: RoutedItem[],
  lookbackMs: number,
): Promise<void> {
  const { byStation } = splitByStation(cfg, items);
  let inserted = 0;
  for (const s of cfg.stations) {
    const own = byStation.get(s.id);
    if (!own?.length || !s.deviceId) continue;
    const known = await TrendyolAutoJobModel.exists({
      packageId: { $regex: `^${escapeRe(key)}(-[re]\\d+)?:st:${escapeRe(s.id)}$` },
      createdAt: { $gte: new Date(Date.now() - lookbackMs) },
    });
    if (!known) continue;
    try {
      const r = await TrendyolAutoJobModel.updateOne(
        { packageId: `${cancelKey}:st:${s.id}` },
        {
          $setOnInsert: {
            kind: "station",
            orderNumber: order.number,
            accountName: `${s.name} · ${order.source} İPTAL`,
            targetDevice: s.deviceId,
            printerName: s.printerName,
            printQueuedAt: new Date(),
            receipt: buildStationChangeTicket(s.name, order, [], [], { added: [], removed: own }, false),
            tally: { station: s.id, channel: "paket", ref, items: [] },
          },
        },
        { upsert: true },
      );
      if (r.upsertedCount) inserted++;
    } catch (err) {
      // Aynı anda iki istek: unique hatası = zaten kuyrukta.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }
  if (inserted > 0) await notifyPrintAgents();
}

// Panel siparişi iptal edildi / silindi. before: işlem ÖNCESİ kayıt.
export async function queueOrderCancelStations(orderId: string, before: EditedOrder): Promise<void> {
  if (before.status !== "pending" && before.status !== "preparing") return;
  const cfg = await readStationConfig();
  if (!stationsActive(cfg)) return;
  await queueCancelTickets(
    cfg,
    `order-${orderId}`,
    // Zamanlı: iptal geri alınıp fırına yeniden gönderilen sipariş tekrar iptal edilebilir.
    `order-${orderId}-x${Date.now()}`,
    `order:${orderId}`,
    { source: "PANEL", number: String(before.orderNumber), createdAt: before.createdAt ?? new Date() },
    routePanelItems(before.items),
    EDIT_LOOKBACK_MS,
  );
}

// Trendyol iptalleri: intake yalnız Created/Picking çeker, iptal edilen paket
// oradan sessizce düşer. Son saatlerde fırına giden paket varsa iptal listesine
// bakılır; yoksa Trendyol'a hiç sorulmaz.
export async function queueTrendyolCancels(): Promise<void> {
  const cfg = await readStationConfig();
  if (!stationsActive(cfg)) return;
  const since = Date.now() - CANCEL_LOOKBACK_MS;
  const jobs = await TrendyolAutoJobModel.find({ packageId: /^ty-/, kind: "station", createdAt: { $gte: new Date(since) } })
    .select("packageId")
    .lean<{ packageId: string }[]>();
  const keys = new Set(jobs.map((j) => j.packageId.split(":st:")[0]));
  const open = new Set([...keys].filter((k) => !k.endsWith("-x") && !keys.has(`${k}-x`)));
  if (!open.size) return;

  const res = await listTrendyolPackages({
    packageStatuses: "Cancelled,UnSupplied",
    modificationStartDate: since,
    modificationEndDate: Date.now(),
    size: 50,
  });
  if (!res.ok) {
    console.warn("[station trendyol cancels]", res.status, res.error);
    return;
  }
  for (const p of res.data.content) {
    const key = `ty-${p.id}`;
    if (!open.has(key)) continue;
    await queueCancelTickets(
      cfg,
      key,
      `${key}-x`,
      `ty:${p.id}`,
      { source: "TRENDYOL", number: String(p.orderNumber), createdAt: new Date(p.packageCreationDate) },
      await trendyolItems(cfg, p),
      CANCEL_LOOKBACK_MS,
    );
  }
}

// Panel siparişinin en son istasyon fişi (yoksa null): ne zaman istendi,
// basıldı mı. "Fırın Gönder" düğmesi buna bakıp tekrar basmadan önce sorar.
export async function lastOrderStation(orderId: string): Promise<{ at: Date; printed: boolean } | null> {
  await connectDB();
  const j = await TrendyolAutoJobModel.findOne({ packageId: { $regex: `^order-${escapeRe(orderId)}(-[re]\\d+)?:st:` } })
    .sort({ createdAt: -1 })
    .select("createdAt printedAt")
    .lean<{ createdAt?: Date; printedAt?: Date }>();
  if (!j?.createdAt) return null;
  return { at: j.printedAt ?? j.createdAt, printed: !!j.printedAt };
}

// Menünün içindeki ürün başka istasyonunsa oraya da gider: "Aile Menü"deki 4
// lahmacun, "Kebap Menü"ye eklenen lahmacun → fırın. Müşterinin seçtiklerine hep
// bakılır; içerik yazısına yalnız menünün kendisi hiçbir kategoriye uymuyorsa
// (yoksa "Kilo Kanat"ın yanındaki tırnak pide de fırına fiş bastırırdı).
async function trendyolItems(
  cfg: PrintStationConfig,
  p: TrendyolPackage,
  groupName?: (id: number) => string | undefined,
): Promise<RoutedItem[]> {
  const match = await catalogMatcher();
  const stationFor = stationFinder(cfg);
  return p.lines.flatMap((line) => {
    const c = trendyolLineDetails(line, groupName, false);
    const m = match(line.name);
    const qty = line.items?.length || 1;
    const main: RoutedItem = {
      category: m?.category ?? null,
      productId: m?.productId ?? null,
      tally: { n: m?.name ?? line.name, q: qty },
      ticket: {
        qty: String(qty),
        name: line.name,
        contents: c.contents,
        details: c.choices.map((g) => g.text),
        removed: c.removed,
      },
    };
    const mainStation = stationFor(main);
    const parts = [
      ...c.choices.flatMap((g) => g.names.map(countedName)),
      ...(!m && c.contents ? contentParts(c.contents) : []),
    ];
    const inner = parts.flatMap((part): RoutedItem[] => {
      const pm = match(part.name);
      const sid = pm && stationFor(pm);
      if (!pm || !sid || sid === mainStation) return [];
      const q = part.qty * qty;
      return [
        {
          category: pm.category,
          productId: pm.productId,
          tally: { n: pm.name ?? part.name, q },
          ticket: {
            qty: String(q),
            name: part.name.charAt(0).toLocaleUpperCase("tr") + part.name.slice(1),
            // Yalnız bu ürünü ilgilendiren seçim: "Lahmacun Acı: Acılı".
            details: [
              `${line.name.replace(/\s*\(.*\)\s*$/, "")} içinden`,
              ...c.choices.filter((g) => g.label && match(g.label)?.category === pm.category).map((g) => g.text),
            ],
            removed: [],
          },
        },
      ];
    });
    return [main, ...inner];
  });
}

// Trendyol paketi (kasa programının yoklamasında, kabulden sonra).
export async function queueTrendyolStations(
  cfg: PrintStationConfig,
  p: TrendyolPackage,
  accountName: string,
  groupName?: (id: number) => string | undefined,
): Promise<void> {
  if (!stationsActive(cfg) || !recentEnough(cfg, new Date(p.packageCreationDate))) return;
  await queueStationTickets(
    cfg,
    `ty-${p.id}`,
    `ty:${p.id}`,
    {
      source: `TRENDYOL · ${accountName}`,
      number: String(p.orderNumber),
      createdAt: new Date(p.packageCreationDate),
      notes: mapTrendyolPackageToOrder(p).notes,
    },
    await trendyolItems(cfg, p, groupName),
  );
}

// Yemeksepeti canlı siparişleri (eklenti yakaladıkça).
export async function queueYemeksepetiStations(orderIds: string[]): Promise<void> {
  if (!orderIds.length) return;
  const cfg = await readStationConfig();
  if (!stationsActive(cfg)) return;
  await connectDB();
  const docs = await YemeksepetiOrderModel.find({ orderId: { $in: orderIds } }).lean<YsOrderDoc[]>();
  const match = await catalogMatcher();
  const routeYsItems = (items: OrderItem[]) =>
    items.map((it) => {
      const m = match(it.product.name);
      return panelItem(it, { category: m?.category ?? null, productId: m?.productId ?? null, name: m?.name ?? null });
    });
  for (const d of docs) {
    if (isYsCancelled(d)) {
      if (d.dispatchedAt) continue; // yola çıkmış, yapılacak bir şey yok
      const o = ysDocToOrder(d);
      await queueCancelTickets(
        cfg,
        `ys-${d.orderId}`,
        `ys-${d.orderId}-x`,
        `ys:${d.orderId}`,
        { source: "YEMEKSEPETİ", number: o.orderCode ?? String(o.orderNumber), createdAt: o.createdAt },
        routeYsItems(o.items),
        CANCEL_LOOKBACK_MS,
      );
      continue;
    }
    if (!d.placedAt || !recentEnough(cfg, new Date(d.placedAt))) continue;
    // Henüz kabul edilmemiş (NEW) → basma; kabul edilince durum
    // değişir, eklenti yeniden gönderir ve o zaman basılır (Trendyol ile aynı).
    const state = (d.liveState ?? "").toUpperCase();
    if (!state || state === "NEW") continue;
    const o = ysDocToOrder(d);
    if (!o.items.length) continue;
    await queueStationTickets(
      cfg,
      `ys-${d.orderId}`,
      `ys:${d.orderId}`,
      { source: "YEMEKSEPETİ", number: o.orderCode ?? String(o.orderNumber), createdAt: o.createdAt, notes: o.notes },
      routeYsItems(o.items),
    );
  }
}

// Ayarlar'dan "Deneme fişi": yalnız o istasyonun bilgisayarı, o yazıcıya basar.
export async function queueStationTest(s: PrintStation): Promise<void> {
  await connectDB();
  const now = new Date();
  await TrendyolAutoJobModel.create({
    packageId: `test-st-${s.id}-${now.getTime()}`,
    kind: "test",
    accountName: `${s.name} istasyonu`,
    targetDevice: s.deviceId,
    printerName: s.printerName,
    printQueuedAt: now,
    receipt: buildStationTestTicket(s.name, s.printerName),
  });
  await notifyPrintAgents();
}
