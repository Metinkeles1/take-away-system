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
import type { TrendyolPackage } from "@/lib/integrations/trendyol/client";
import { lineChoiceGroups } from "@/lib/integrations/trendyol/packageUtils";
import { mapTrendyolPackageToOrder } from "@/lib/integrations/trendyol/courierMap";
import { ysDocToOrder, type YsOrderDoc } from "@/lib/yemeksepeti/toOrder";
import { getMenuCategories } from "@/actions/menuCategories";
import { notifyPrintAgents } from "@/lib/pusher/server";
import type { OrderItem } from "@/types";
import {
  buildStationTestTicket,
  buildStationTicket,
  choiceGroupText,
  type StationTicketItem,
  type StationTicketOrder,
} from "./receipt";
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

async function queueStationTickets(
  cfg: PrintStationConfig,
  key: string,
  ref: string, // sayım için sipariş kimliği (yeniden basımda aynı kalır)
  order: StationTicketOrder,
  items: RoutedItem[],
): Promise<number> {
  const stationOf = new Map<string, string>();
  for (const s of cfg.stations) for (const c of s.categories) stationOf.set(c, s.id);
  const productStation = new Map<string, string>();
  for (const s of cfg.stations) for (const p of s.products ?? []) productStation.set(p, s.id);

  const byStation = new Map<string, StationTicketItem[]>();
  const tallyOf = new Map<string, TallyItem[]>();
  for (const it of items) {
    const sid =
      (it.productId ? productStation.get(it.productId) : undefined) ??
      (it.category === null ? cfg.fallbackStationId : stationOf.get(it.category));
    if (!sid) continue; // istasyonu olmayan kategori (içecek, tatlı…) → yalnız kasa fişi
    const ticket = it.category === null ? { ...it.ticket, unmatched: true } : it.ticket;
    byStation.set(sid, [...(byStation.get(sid) ?? []), ticket]);
    tallyOf.set(sid, [...(tallyOf.get(sid) ?? []), it.tally]);
  }

  let queued = 0;
  let inserted = 0; // gerçekten yeni eklenen (zaten kuyruktaysa dürtme → döngü olmasın)
  for (const s of cfg.stations) {
    const own = byStation.get(s.id);
    if (!own?.length || !s.deviceId) continue;
    const others = cfg.stations
      .filter((o) => o.id !== s.id && (byStation.get(o.id)?.length ?? 0) > 0)
      .map((o) => ({ name: o.name, items: byStation.get(o.id)! }));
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
    (doc.items ?? []).map((it) =>
      panelItem(it, { category: it.product?.category ?? null, productId: it.product?.id ?? null }),
    ),
  );
}

// Panel siparişinin en son istasyon fişi (yoksa null): ne zaman istendi,
// basıldı mı. "Fırın Gönder" düğmesi buna bakıp tekrar basmadan önce sorar.
export async function lastOrderStation(orderId: string): Promise<{ at: Date; printed: boolean } | null> {
  await connectDB();
  const esc = orderId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const j = await TrendyolAutoJobModel.findOne({ packageId: { $regex: `^order-${esc}(-r\\d+)?:st:` } })
    .sort({ createdAt: -1 })
    .select("createdAt printedAt")
    .lean<{ createdAt?: Date; printedAt?: Date }>();
  if (!j?.createdAt) return null;
  return { at: j.printedAt ?? j.createdAt, printed: !!j.printedAt };
}

// Trendyol paketi (kasa programının yoklamasında, kabulden sonra).
export async function queueTrendyolStations(
  cfg: PrintStationConfig,
  p: TrendyolPackage,
  accountName: string,
  groupName?: (id: number) => string | undefined,
): Promise<void> {
  if (!stationsActive(cfg) || !recentEnough(cfg, new Date(p.packageCreationDate))) return;
  const match = await catalogMatcher();
  const items: RoutedItem[] = p.lines.map((line) => {
    const c = lineChoiceGroups(line, groupName);
    const m = match(line.name);
    return {
      category: m?.category ?? null,
      productId: m?.productId ?? null,
      tally: { n: m?.name ?? line.name, q: line.items?.length || 1 },
      ticket: {
        qty: String(line.items?.length || 1),
        name: line.name,
        details: c.groups.map((g) => choiceGroupText(g, false)),
        removed: c.removed,
      },
    };
  });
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
    items,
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
  for (const d of docs) {
    if (!d.placedAt || !recentEnough(cfg, new Date(d.placedAt))) continue;
    // Henüz kabul edilmemiş (NEW) ya da iptal → basma; kabul edilince durum
    // değişir, eklenti yeniden gönderir ve o zaman basılır (Trendyol ile aynı).
    const state = (d.liveState ?? "").toUpperCase();
    if (!state || state === "NEW" || state === "CANCELLED") continue;
    const o = ysDocToOrder(d);
    if (!o.items.length) continue;
    await queueStationTickets(
      cfg,
      `ys-${d.orderId}`,
      `ys:${d.orderId}`,
      { source: "YEMEKSEPETİ", number: o.orderCode ?? String(o.orderNumber), createdAt: o.createdAt, notes: o.notes },
      o.items.map((it) => {
        const m = match(it.product.name);
        return panelItem(it, { category: m?.category ?? null, productId: m?.productId ?? null, name: m?.name ?? null });
      }),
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
