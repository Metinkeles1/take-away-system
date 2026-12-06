import "server-only";

// KÖPRÜ: POS modülünün paket sistemine dokunduğu TEK dosya.
// Kullandıkları: istasyon ayarı (Ayarlar → İstasyonlar), yazdırma kuyruğu
// (TrendyolAutoJob kind "station") ve kasa programını uyandıran Pusher bildirimi.
// Sistemler ayrılırsa yalnız bu dosya POS'un kendi yazıcı/ayar katmanıyla
// değiştirilir; contract.ts ve ticket.ts olduğu gibi kalır.
//
// Paket tarafı bu klasörü HİÇ import etmez → klasör silinince paket sistemi
// etkilenmez.

import { connectDB } from "@/lib/mongodb";
import TrendyolAutoJobModel from "@/models/TrendyolAutoJob";
import { notifyPrintAgents } from "@/lib/pusher/server";
import { readStationConfig } from "@/lib/printAgent/stations";
import type { PrintStationConfig } from "@/lib/printAgent/stationTypes";
import { backlogLines, stationBacklog, withItems, type TallyItem } from "@/lib/printAgent/backlog";
import type { PosQueueResult, PosStation, PosTicket, PosTicketItem, PosTicketRequest } from "./contract";
import { buildPosTicket, POS_BANNER } from "./ticket";

// Yalnız gerçekten basabilen istasyonlar: özellik açık + bilgisayar seçili.
function toPosStations(cfg: PrintStationConfig): PosStation[] {
  if (!cfg.enabled) return [];
  return cfg.stations
    .filter((s) => s.deviceId)
    .map((s) => ({ id: s.id, ad: s.name, kategoriler: s.categories, urunler: s.products ?? [] }));
}

// Bekleyen sayımına giden adetler: sipariş/ek artı, iptal eksi, değişiklik
// eskiyi çıkarır yeniyi ekler. Ad panel fişleriyle aynı: "Lahmacun (Yarım)".
function tallyItems(t: PosTicket): TallyItem[] {
  const conv = (items: PosTicketItem[], sign: number) =>
    items.map((k) => ({ n: `${k.ad}${k.porsiyon ? ` (${k.porsiyon})` : ""}`, q: sign * k.adet }));
  if (t.tur === "iptal") return conv(t.kalemler, -1);
  if (t.tur === "degisiklik") return [...conv(t.kalemler, -1), ...conv(t.yeni ?? [], 1)];
  return conv(t.kalemler, 1);
}

export async function listPosStations(): Promise<PosStation[]> {
  return toPosStations(await readStationConfig());
}

export async function queuePosTickets(req: PosTicketRequest): Promise<PosQueueResult> {
  const cfg = await readStationConfig();
  const printable = new Map(toPosStations(cfg).map((s) => [s.id, s]));
  const full = new Map(cfg.stations.map((s) => [s.id, s]));
  await connectDB();

  const result: PosQueueResult = { basilan: [], atlanan: [] };
  let inserted = 0;
  for (const [i, t] of req.fisler.entries()) {
    const st = printable.get(t.istasyonId);
    const s = full.get(t.istasyonId);
    if (!st || !s) {
      result.atlanan.push(t.istasyonId);
      continue;
    }
    // Birlikte çıkacaklar (yalnız sipariş fişlerinde): aynı gönderimdeki diğer
    // fişli istasyonların siparişi + POS'un bildirdiği fişsiz istasyon ürünleri
    // (Izgara'daki kebap → lahmacun onu bekler).
    const isOrder = (k: string) => k === "siparis" || k === "ek";
    const others = isOrder(t.tur)
      ? [
          ...req.fisler
            .filter((o) => o !== t && isOrder(o.tur) && printable.has(o.istasyonId))
            .map((o) => ({ name: printable.get(o.istasyonId)!.ad, items: o.kalemler })),
          ...(req.birlikte ?? [])
            .filter((g) => g.ad.toLocaleLowerCase("tr") !== s.name.toLocaleLowerCase("tr"))
            .map((g) => ({ name: g.ad, items: g.kalemler })),
        ]
      : [];
    const tally = tallyItems(t);
    // Sayım bozulursa fiş yine basılsın: toplamsız.
    const footer = await stationBacklog(s.id)
      .then((b) => backlogLines(s.name, withItems(b, "salon", tally)))
      .catch((err) => {
        console.error("[stationBacklog]", err);
        return [];
      });
    const receipt = buildPosTicket(s.name, req, t, others);
    receipt.splice(receipt.length - 1, 0, ...footer); // son boşluktan önce
    try {
      const r = await TrendyolAutoJobModel.updateOne(
        { packageId: `pos:${req.anahtar}:${i}:${t.istasyonId}` },
        {
          $setOnInsert: {
            kind: "station",
            orderNumber: req.masa,
            accountName: `${s.name} · ${req.kaynak} ${POS_BANNER[t.tur]}`,
            targetDevice: s.deviceId,
            printerName: s.printerName,
            printQueuedAt: new Date(),
            receipt,
            tally: { station: s.id, channel: "salon", ref: `pos:${req.anahtar}`, items: tally },
          },
        },
        { upsert: true },
      );
      if (r.upsertedCount) inserted++;
    } catch (err) {
      // Aynı anda iki istek: unique hatası = zaten kuyrukta.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
    result.basilan.push({
      istasyonId: st.id,
      ad: st.ad,
      adet: t.kalemler.reduce((n, k) => n + k.adet, 0),
    });
  }
  if (inserted > 0) await notifyPrintAgents();
  return result;
}
