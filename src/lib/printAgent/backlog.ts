import "server-only";

// İstasyonda ŞU AN bekleyen ürün sayısı ("FIRINDA BEKLEYEN: 60 Lahmacun —
// Paket 50 · Salon 10"). Her istasyon fişi kuyruğa girerken altına basılır;
// kâğıt değişmez → usta en son fişe bakar.
//
// Kaynak: istasyon iş kayıtlarının `tally` alanı (TrendyolAutoJob kind
// "station"). Yalnız bu özellikten sonra basılan fişler sayılır.
//  - Paket: kurye üstlenince / yola çıkınca / iptalde düşer. Kurye
//    üstlenmeyi unutursa PAKET_MS sonra kendiliğinden düşer.
//  - Salon: POS "servis edildi" bildirmiyor → SALON_MS sonra düşer. İptal ve
//    değişiklik fişleri eksi/artı olarak işlenir.

import { connectDB } from "@/lib/mongodb";
import TrendyolAutoJobModel from "@/models/TrendyolAutoJob";
import OrderModel from "@/models/Order";
import TrendyolOrderModel from "@/models/TrendyolOrder";
import TrendyolCourierPackageModel from "@/models/TrendyolCourierPackage";
import YemeksepetiOrderModel from "@/models/YemeksepetiOrder";
import { isYsCancelled } from "@/lib/yemeksepeti/toOrder";
import type { ReceiptLine } from "./receipt";

export const PAKET_MS = 40 * 60_000;
export const SALON_MS = 20 * 60_000;

export type TallyChannel = "paket" | "salon";
export interface TallyItem {
  n: string; // ürün adı (menüdeki ad + porsiyon)
  q: number; // adet; salon iptalinde eksi
}
// Paket ref: "order:<id>" · "ty:<packageId>" · "ys:<orderId>" — yeniden
// basılan fiş aynı ref'i taşır, iki kez sayılmaz. Salon ref: "pos:<anahtar>".
export interface StationTally {
  station: string;
  channel: TallyChannel;
  ref: string;
  items: TallyItem[];
}

export type Backlog = Map<string, { paket: number; salon: number }>;

function add(b: Backlog, ch: TallyChannel, items: TallyItem[]) {
  for (const it of items) {
    if (!it.n || !Number.isFinite(it.q)) continue;
    const cur = b.get(it.n) ?? { paket: 0, salon: 0 };
    cur[ch] += it.q;
    b.set(it.n, cur);
  }
}

const TY_DONE = /shipped|deliver|cancel|unsupplied|return/i;

// Kurye üstlendi / yola çıktı / teslim / iptal → artık istasyonda beklemiyor.
async function finishedRefs(refs: string[]): Promise<Set<string>> {
  const ids = (p: string) => refs.filter((r) => r.startsWith(p)).map((r) => r.slice(p.length));
  const panel = ids("order:");
  const ty = ids("ty:");
  const ys = ids("ys:");
  const done = new Set<string>();

  const [orders, tyPkgs, tyArch, ysDocs] = await Promise.all([
    panel.length
      ? OrderModel.find({ id: { $in: panel } }, { id: 1, status: 1, courier: 1 }).lean<{ id: string; status?: string; courier?: string }[]>()
      : [],
    ty.length
      ? TrendyolCourierPackageModel.find({ packageId: { $in: ty } }, { packageId: 1, courier: 1 }).lean<{ packageId: string; courier?: string }[]>()
      : [],
    ty.length
      ? TrendyolOrderModel.find({ packageId: { $in: ty } }, { packageId: 1, packageStatus: 1, shippedAt: 1, deliveredAt: 1 }).lean<
          { packageId: string; packageStatus?: string; shippedAt?: Date; deliveredAt?: Date }[]
        >()
      : [],
    ys.length
      ? YemeksepetiOrderModel.find(
          { orderId: { $in: ys } },
          { orderId: 1, status: 1, liveState: 1, courier: 1, shippedAt: 1, dispatchedAt: 1, deliveredAt: 1 },
        ).lean<{ orderId: string; status?: string; liveState?: string; courier?: string; shippedAt?: Date; dispatchedAt?: Date; deliveredAt?: Date }[]>()
      : [],
  ]);

  // Panel siparişi silinmişse de düşer.
  const seen = new Set(orders.map((o) => o.id));
  for (const id of panel) if (!seen.has(id)) done.add(`order:${id}`);
  for (const o of orders) {
    if (o.courier || (o.status !== "pending" && o.status !== "preparing")) done.add(`order:${o.id}`);
  }
  for (const p of tyPkgs) if (p.courier) done.add(`ty:${p.packageId}`);
  for (const a of tyArch) {
    if (a.shippedAt || a.deliveredAt || TY_DONE.test(a.packageStatus ?? "")) done.add(`ty:${a.packageId}`);
  }
  for (const d of ysDocs) {
    if (d.courier || d.shippedAt || d.dispatchedAt || d.deliveredAt || isYsCancelled(d)) done.add(`ys:${d.orderId}`);
  }
  return done;
}

// Bu istasyonda bekleyenler. excludeRef: şu an basılan paket (yeniden basımda
// eski kaydı ikinci kez saymamak için) — çağıran kendi ürünlerini ayrıca ekler.
export async function stationBacklog(stationId: string, excludeRef?: string): Promise<Backlog> {
  await connectDB();
  const now = Date.now();
  const jobs = await TrendyolAutoJobModel.find(
    { kind: "station", "tally.station": stationId, createdAt: { $gte: new Date(now - Math.max(PAKET_MS, SALON_MS)) } },
    { tally: 1, createdAt: 1 },
  ).lean<{ tally: StationTally; createdAt: Date }[]>();

  const b: Backlog = new Map();
  const paket = new Map<string, TallyItem[]>(); // ref başına tek kayıt
  for (const j of jobs) {
    const t = j.tally;
    if (!t?.items?.length) continue;
    const age = now - new Date(j.createdAt).getTime();
    if (t.channel === "salon") {
      if (age <= SALON_MS) add(b, "salon", t.items);
    } else if (age <= PAKET_MS && t.ref !== excludeRef && !paket.has(t.ref)) {
      paket.set(t.ref, t.items);
    }
  }
  if (paket.size) {
    const done = await finishedRefs([...paket.keys()]);
    for (const [ref, items] of paket) if (!done.has(ref)) add(b, "paket", items);
  }
  return b;
}

export function withItems(b: Backlog, ch: TallyChannel, items: TallyItem[]): Backlog {
  const copy: Backlog = new Map([...b].map(([k, v]) => [k, { ...v }]));
  add(copy, ch, items);
  return copy;
}

const fmt = (n: number) => String(Math.round(n * 10) / 10).replace(".", ",");

// Fişin altına: kutulu başlık + çoktan aza ürünler, altında paket/salon ayrımı.
export function backlogLines(stationName: string, b: Backlog): ReceiptLine[] {
  const rows = [...b]
    .map(([n, v]) => ({ n, paket: Math.max(0, v.paket), salon: Math.max(0, v.salon) }))
    .map((r) => ({ ...r, total: r.paket + r.salon }))
    .filter((r) => r.total > 0)
    .sort((a, c) => c.total - a.total || a.n.localeCompare(c.n, "tr"));
  if (!rows.length) return [];
  const out: ReceiptLine[] = [
    { k: "sp", h: 4 },
    { k: "hr", solid: true, w: 2 },
    { k: "t", x: `${stationName.toLocaleUpperCase("tr")} - ŞU AN BEKLEYEN`, s: 2, pt: 13, b: true, a: "c", box: true },
  ];
  for (const r of rows) {
    out.push({ k: "t", x: `${fmt(r.total)} ${r.n}`, s: 2, pt: 16, b: true });
    const parts = [r.paket > 0 && `Paket ${fmt(r.paket)}`, r.salon > 0 && `Salon ${fmt(r.salon)}`].filter(Boolean);
    out.push({ k: "t", x: `   ${parts.join(" · ")}`, s: 1, pt: 12, b: true });
  }
  return out;
}
