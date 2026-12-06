"use server";

import {
  listTrendyolPackages,
  deliverTrendyolPackage,
  markTrendyolPackageInvoiced,
  shipTrendyolPackage,
} from "@/lib/integrations/trendyol/client";
import { mapTrendyolPackageToOrder } from "@/lib/integrations/trendyol/courierMap";
import { connectDB } from "@/lib/mongodb";
import TrendyolCourierPackageModel from "@/models/TrendyolCourierPackage";
import SettingModel from "@/models/Setting";
import {
  assignTrendyolCourier,
  clearTrendyolCourier,
  recordTrendyolDelivered,
  recordTrendyolShipped,
  upsertTrendyolPackages,
} from "@/lib/trendyol/archive";
import { autoMarkReadyTrendyolPackages } from "@/lib/trendyol/autoReady";
import { after } from "next/server";
import { notifyOrdersChanged } from "@/lib/pusher/server";
import type { Order } from "@/types";

// Trendyol hesabı tanımlı mı? Tanımlı değilse özellik sessizce devre dışı kalır
// (kurye kendi siparişleriyle çalışmaya devam eder, hata gösterilmez).
import {
  isTrendyolConfigured as trendyolConfigured,
  trendyolAccountLabeler,
} from "@/lib/integrations/trendyol/accounts";

// Paylaşımlı depodaki Trendyol siparişleri — API'ye DOKUNMAZ, sadece Mongo okur.
// getCourierBoard bunu her poll'da çağırır (ucuz sorgu); böylece tüm kuryeler
// aynı listeyi görür, kimse ayrıca "çek"e basmak zorunda kalmaz.
export async function getStoredTrendyolCourierOrders(): Promise<Order[]> {
  if (!(await trendyolConfigured())) return [];
  try {
    await connectDB();
    const docs = await TrendyolCourierPackageModel.find()
      .sort({ createdAt: 1 })
      .lean();
    // courier alanı doc'ta ayrı tutulur (sync order'ı ezer, courier'a dokunmaz) →
    // okurken order'a iliştir. status ise order içinde (courierMap'ten) gelir.
    return docs.map((d) => ({
      ...(d.order as Order),
      courier: d.courier ?? undefined,
    }));
  } catch (err) {
    console.warn("[trendyol stored read]", err);
    return [];
  }
}

// Trendyol'dan TAZE çeker → paylaşımlı depoyu günceller → Pusher ile herkese yayar.
// Yalnızca "çek"e basınca (veya elle yenileyince) çalışır; sürekli polling YOK →
// API tüketimi düşük kalır. Yayın sayesinde tüm kurye ekranları anında güncellenir.
//
// Yalnızca SENİN taşıdığın paketler (deliveryType "STORE") rota/teslim için
// anlamlı; Model 2 ("GO") siparişlerini Trendyol'un kendi kuryesi taşır.
// Statü: Picking (kabul) + Invoiced (hazır) + Shipped (yola çıktı, teslim olmadı)
// = kuryenin elindeki, henüz teslim edilmemiş paketler.
export async function syncTrendyolCourierPackages(): Promise<{
  ok: boolean;
  orders: Order[];
  configured: boolean;
  error?: string;
}> {
  if (!(await trendyolConfigured())) {
    return { ok: true, orders: [], configured: false };
  }

  try {
    const res = await listTrendyolPackages({
      packageStatuses: "Picking,Invoiced,Shipped",
      size: 50,
    });
    if (!res.ok) {
      return { ok: false, orders: [], configured: true, error: res.error };
    }

    // Hazırlık süresi dolmuş, kuryenin "Yola çıktım" demediği paketler → Hazırlandı.
    try {
      const ready = new Set(await autoMarkReadyTrendyolPackages(res.data.content));
      for (const p of res.data.content) if (ready.has(p.id)) p.packageStatus = "Invoiced";
    } catch (readyErr) {
      console.warn("[trendyol auto-ready]", readyErr);
    }

    const label = await trendyolAccountLabeler();
    const orders = res.data.content
      .filter((p) => p.deliveryType === "STORE")
      .map((p) => {
        const o = mapTrendyolPackageToOrder(p);
        const account = label(p.supplierId);
        return account ? { ...o, trendyolAccount: account } : o;
      });

    // Paylaşımlı depoyu aktif setle senkronla: aktifleri upsert et, artık aktif
    // olmayanları (teslim/iptal edildi ya da listeden düştü) sil.
    await connectDB();
    const now = new Date();
    const activeIds = orders
      .map((o) => o.externalRef)
      .filter((id): id is string => Boolean(id));

    // Liste gerçekten değişti mi (paket eklendi/düştü ya da statü değişti)?
    // Otomatik çekme sık çalıştığı için Pusher'ı sadece değişiklikte yayarız —
    // aksi halde her turda tüm ekranlar boşuna yeniden yüklenirdi.
    const signature = (rows: { id?: string; status?: string }[]) =>
      rows
        .map((r) => `${r.id}:${r.status}`)
        .sort()
        .join("|");
    const before = await TrendyolCourierPackageModel.find()
      .select({ packageId: 1, "order.status": 1 })
      .lean<{ packageId: string; order?: { status?: string } }[]>();
    const changed =
      signature(before.map((d) => ({ id: d.packageId, status: d.order?.status }))) !==
      signature(orders.map((o) => ({ id: o.externalRef, status: o.status })));

    if (orders.length > 0) {
      await TrendyolCourierPackageModel.bulkWrite(
        orders.map((o) => ({
          updateOne: {
            filter: { packageId: o.externalRef },
            update: { $set: { order: o, syncedAt: now } },
            upsert: true,
          },
        })),
      );
    }
    // Listeden düşecek (başka yerden teslim/iptal edilmiş) ama bir kuryenin
    // üstlendiği paketler: kurye bilgisi silinmeden arşive geçirilir — kurye
    // ekranında "Teslim"e basılmasa da performansa sayılsın.
    try {
      const leaving = await TrendyolCourierPackageModel.find({
        packageId: { $nin: activeIds },
        courier: { $nin: [null, ""] },
      })
        .select({ packageId: 1, courier: 1 })
        .lean();
      for (const d of leaving) {
        if (d.courier) await assignTrendyolCourier([d.packageId], d.courier);
      }
    } catch (archiveErr) {
      console.warn("[trendyol courier → archive courier]", archiveErr);
    }

    // activeIds boşsa $nin [] her şeyi eşler → depo temizlenir (doğru davranış).
    await TrendyolCourierPackageModel.deleteMany({
      packageId: { $nin: activeIds },
    });

    // Çekilen paketler (GO dahil) sipariş arşivine de yazılır — hata sync'i bozmasın.
    try {
      await upsertTrendyolPackages(res.data.content);
    } catch (archiveErr) {
      console.warn("[trendyol courier → archive]", archiveErr);
    }

    await markSynced(now);
    if (changed) await notifyOrdersChanged("trendyol-courier-sync");
    return { ok: true, orders, configured: true };
  } catch (err) {
    return {
      ok: false,
      orders: [],
      configured: true,
      error:
        err instanceof Error ? err.message : "Trendyol siparişleri alınamadı",
    };
  }
}

// ─── Otomatik çekme ──────────────────────────────────────────────────────────
// Açık ekranlar (panel + kuryeler) dakikada bir /api/trendyol/auto-sync'e sorar;
// Trendyol'a gerçekten gitmek en fazla AUTO_SYNC_MS'de bir olur — kaç ekran açık
// olursa olsun. Son çekme anı Setting'te tutulur; elle "çek" de bunu günceller.
const AUTO_SYNC_KEY = "trendyolCourierSyncedAt";
const AUTO_SYNC_MS = 2 * 60_000;
// İstemci zamanlayıcısının kayması yüzünden bir turu kaçırmasın diye pay.
const AUTO_SYNC_SLACK_MS = 10_000;

async function markSynced(at: Date): Promise<void> {
  await SettingModel.updateOne(
    { key: AUTO_SYNC_KEY },
    { $set: { value: at } },
    { upsert: true },
  );
}

// Çekme sırası bizde mi? Atomik: aynı anda soran iki ekrandan yalnızca biri
// kazanır. Kayıt tazeyse filtre eşleşmez → upsert aynı key'i eklemeye çalışır →
// unique hatası = "başkası az önce çekti".
async function claimAutoSyncSlot(): Promise<boolean> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - AUTO_SYNC_MS + AUTO_SYNC_SLACK_MS);
  try {
    const doc = await SettingModel.findOneAndUpdate(
      {
        key: AUTO_SYNC_KEY,
        $or: [{ value: { $lt: cutoff } }, { value: { $exists: false } }],
      },
      { $set: { value: now } },
      { upsert: true, new: true },
    );
    return Boolean(doc);
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false;
    throw err;
  }
}

// Sırası geldiyse Trendyol'dan çeker; gelmediyse hiçbir şey yapmaz (ucuz).
export async function autoSyncTrendyolCourierPackages(): Promise<{
  ran: boolean;
  ok: boolean;
}> {
  if (!(await trendyolConfigured())) return { ran: false, ok: true };
  await connectDB();
  if (!(await claimAutoSyncSlot())) return { ran: false, ok: true };
  const res = await syncTrendyolCourierPackages();
  return { ran: true, ok: res.ok };
}

// Trendyol siparişini teslim işaretler (manual-delivered). Kurye kartındaki
// "Teslim" bu siparişler için DB yerine bunu çağırır. packageId = order.externalRef.
// Başarılıysa paylaşımlı depodan da siler + Pusher ile diğer kuryelerden düşürür.
// courier: cihazda seçili kurye (tek-kurye modunda paket üstlenilmediği için
// teslim edeni ancak burada öğreniriz); yoksa depodaki üstlenen kurye kullanılır.
export async function deliverTrendyolCourierPackage(
  packageId: string,
  courier?: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await deliverTrendyolPackage(packageId);
    if (!res.ok) {
      return { ok: false, error: res.error || "Trendyol teslim güncellenemedi" };
    }
    // Teslim başarılı: paylaşımlı depodan düşür ve tüm ekranlara yay. Bu adımın
    // hatası teslimi geçersiz kılmaz (asıl gerçek Trendyol'da işlendi).
    try {
      await connectDB();
      const doc = await TrendyolCourierPackageModel.findOne({ packageId })
        .select({ courier: 1 })
        .lean();
      const name = courier?.trim() || doc?.courier?.trim() || undefined;
      // Sipariş arşivine teslim eden kurye + gerçek teslim anı (kurye performansı,
      // teslim süresi). Depo birazdan silinir; kalıcı kayıt arşivdedir.
      await recordTrendyolDelivered(packageId, name);
      await TrendyolCourierPackageModel.deleteOne({ packageId });
      await notifyOrdersChanged("trendyol-courier-delivered");
    } catch (cleanupErr) {
      console.warn("[trendyol delivered cleanup]", cleanupErr);
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Trendyol teslim güncellenemedi",
    };
  }
}

// Kurye Trendyol paketini üstlenir (multi-kurye modu). Yarış: yalnızca boşsa ya
// da zaten aynı kuryedeyse yazar; başkası almışsa kim aldığı döner (UI kilitler).
// Kendi siparişlerdeki claimOrder ile aynı mantık, ayrı koleksiyon.
export async function claimTrendyolPackage(
  packageId: string,
  courier: string,
): Promise<{ ok: boolean; error?: string; takenBy?: string }> {
  try {
    const name = courier.trim();
    if (!name) return { ok: false, error: "Kurye adı gerekli" };
    await connectDB();

    const doc = await TrendyolCourierPackageModel.findOneAndUpdate(
      {
        packageId,
        $or: [{ courier: { $exists: false } }, { courier: null }, { courier: name }],
      },
      { $set: { courier: name } },
      { returnDocument: "after" },
    ).lean();

    if (!doc) {
      const current = await TrendyolCourierPackageModel.findOne({ packageId })
        .select("courier")
        .lean();
      const takenBy = (current as { courier?: string } | null)?.courier;
      return {
        ok: false,
        error: takenBy ? `${takenBy} bu paketi aldı` : "Paket bulunamadı",
        takenBy: takenBy ?? undefined,
      };
    }

    // Arşiv yazımı + bildirim yanıttan SONRA: kurye ekranı bu yan işleri beklemez.
    after(async () => {
      await assignTrendyolCourier([packageId], name).catch((e) =>
        console.warn("[trendyol claim → archive]", e),
      );
      await notifyOrdersChanged("trendyol-courier-claimed");
    });
    return { ok: true };
  } catch (err) {
    console.error("[claimTrendyolPackage]", err);
    return { ok: false, error: "Paket alınamadı" };
  }
}

// Yanlış üstlenilmiş Trendyol paketini doğru kurye devralır (basılı tut).
// takeOverOrder ile aynı kural: yalnız paket hâlâ `from` kuryesindeyse.
export async function takeOverTrendyolPackage(
  packageId: string,
  courier: string,
  from: string,
): Promise<{ ok: boolean; error?: string; takenBy?: string }> {
  try {
    const name = courier.trim();
    if (!name) return { ok: false, error: "Kurye adı gerekli" };
    await connectDB();

    const doc = await TrendyolCourierPackageModel.findOneAndUpdate(
      { packageId, courier: from },
      { $set: { courier: name } },
      { returnDocument: "after" },
    ).lean();

    if (!doc) {
      const current = await TrendyolCourierPackageModel.findOne({ packageId })
        .select("courier")
        .lean();
      const cur = current as { courier?: string } | null;
      if (!cur) return { ok: false, error: "Paket bulunamadı" };
      return { ok: false, error: "Paket el değiştirdi", takenBy: cur.courier };
    }

    // Arşiv yazımı + bildirim yanıttan SONRA: kurye ekranı bu yan işleri beklemez.
    after(async () => {
      await assignTrendyolCourier([packageId], name).catch((e) =>
        console.warn("[trendyol take-over → archive]", e),
      );
      await notifyOrdersChanged("trendyol-courier-taken-over");
    });
    return { ok: true };
  } catch (err) {
    console.error("[takeOverTrendyolPackage]", err);
    return { ok: false, error: "Paket devralınamadı" };
  }
}

// Kurye üstlenmeyi bırakır → paket havuza döner. Yalnızca alan kurye bırakabilir.
export async function unclaimTrendyolPackage(
  packageId: string,
  courier: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const name = courier.trim();
    await connectDB();
    const doc = await TrendyolCourierPackageModel.findOneAndUpdate(
      { packageId, courier: name },
      { $unset: { courier: "" } },
    );
    if (!doc) return { ok: false, error: "Bu paketi sen almamışsın" };
    // Arşiv yazımı + bildirim yanıttan SONRA: kurye ekranı bu yan işleri beklemez.
    after(async () => {
      await clearTrendyolCourier(packageId, name).catch((e) =>
        console.warn("[trendyol unclaim → archive]", e),
      );
      await notifyOrdersChanged("trendyol-courier-unclaimed");
    });
    return { ok: true };
  } catch (err) {
    console.error("[unclaimTrendyolPackage]", err);
    return { ok: false, error: "Paket bırakılamadı" };
  }
}

// Birden çok boş Trendyol paketini tek hamlede üstlen (Hepsini Al / haritadan).
// Yalnızca hâlâ boş olanlar yazılır (arada başkası kapmışsa atlanır).
export async function claimManyTrendyolPackages(
  packageIds: string[],
  courier: string,
): Promise<{ ok: boolean; error?: string; claimed?: number }> {
  try {
    const name = courier.trim();
    if (!name || packageIds.length === 0) return { ok: true, claimed: 0 };
    await connectDB();
    const res = await TrendyolCourierPackageModel.updateMany(
      {
        packageId: { $in: packageIds },
        $or: [{ courier: { $exists: false } }, { courier: null }],
      },
      { $set: { courier: name } },
    );
    if (res.modifiedCount > 0) {
      // Arşiv yazımı + bildirim yanıttan SONRA: kurye ekranı beklemez.
      after(async () => {
        const mine = await TrendyolCourierPackageModel.find({
          packageId: { $in: packageIds },
          courier: name,
        })
          .select({ packageId: 1 })
          .lean();
        await assignTrendyolCourier(
          mine.map((d) => d.packageId),
          name,
        ).catch((e) => console.warn("[trendyol claim-many → archive]", e));
        await notifyOrdersChanged("trendyol-courier-claimed-bulk");
      });
    }
    return { ok: true, claimed: res.modifiedCount };
  } catch (err) {
    console.error("[claimManyTrendyolPackages]", err);
    return { ok: false, error: "Paketler alınamadı" };
  }
}

// "Yola çıktım": paketi invoiced (hazır) + manual-shipped (yola çıktı) yapar.
// Trendyol akışı manual-shipped için önce invoiced şart koşar; invoiced zaten
// yapılmışsa hata bloklamaz (sadece loglanır). Başarılıysa cache'teki order.status
// "on-the-way"e çekilir + Pusher → kartta "Teslim" adımı açılır.
export async function shipTrendyolCourierPackage(
  packageId: string,
  courier?: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const inv = await markTrendyolPackageInvoiced(packageId);
    if (!inv.ok) console.warn("[trendyol invoiced]", inv.status, inv.error);
    const ship = await shipTrendyolPackage(packageId);
    if (!ship.ok) {
      return { ok: false, error: ship.error || "Yola çıkış güncellenemedi" };
    }
    try {
      await connectDB();
      await TrendyolCourierPackageModel.updateOne(
        { packageId },
        { $set: { "order.status": "on-the-way" } },
      );
      await recordTrendyolShipped(packageId, courier);
      await notifyOrdersChanged("trendyol-courier-shipped");
    } catch (cleanupErr) {
      console.warn("[trendyol ship cache]", cleanupErr);
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Yola çıkış güncellenemedi",
    };
  }
}
