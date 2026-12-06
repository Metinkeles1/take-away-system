"use server";

import { connectDB } from "@/lib/mongodb";
import OrderModel from "@/models/Order";
import { type GeoPoint, type Order } from "@/types";
import { normalizeOrderItems } from "@/lib/orders/items";
import { after } from "next/server";
import { notifyOrdersChanged } from "@/lib/pusher/server";
import {
  getMultiCourierMode,
  getShopLocation,
  getShopIban,
  getDeliveryTargetMin,
  getCourierCallEnabled,
  type ShopLocation,
  type ShopIban,
} from "@/actions/settings";
import {
  getOpenAccountsByPhone,
  openAccountsExcluding,
} from "@/lib/orders/openAccounts";
import { getAddressBook, geoForCustomer } from "@/lib/customers/geoByPhone";
import { saveAddressGeo } from "@/lib/customers/recordAddress";
import { getStoredTrendyolCourierOrders } from "@/actions/trendyolCourier";
import { getActiveYemeksepetiOrders } from "@/actions/yemeksepetiCourier";
import { getActiveMigrosOrders } from "@/actions/migrosCourier";
import { getActiveCollectionTasks } from "@/actions/collectionTasks";
import type { CollectionTaskView } from "@/types";

// Kurye sayfası için teslim edilmesi gereken siparişler.
// Sadece aktif (teslim/iptal olmamış) siparişleri döner — public sayfa olduğu
// için tüm geçmişi taşımayız, en yeni en üstte.
// Daha önce pinlenmiş konum varsa (müşteri = telefon eşleşmesi), onu
// order.customer.geo'ya iliştiririz; böylece aynı kişi tekrar sipariş verdiğinde
// pin hazır gelir ve "Yol Tarifi" metin geocode yerine kesin koordinata gider.
// Telefon eşleşmesi yeterli (adres metni karşılaştırılmaz) — kurye yanlış görürse
// karttaki "Konumu düzelt" ile günceller.
export async function getCourierOrders(): Promise<Order[]> {
  await connectDB();

  const docs = await OrderModel.find({
    status: { $in: ["pending", "preparing", "on-the-way"] },
  })
    .sort({ createdAt: -1 })
    .lean();

  // Bu siparişlerdeki müşterilerin adres/pin listesini tek sorguda çek.
  // Telefon eşleşmesi rakam bazlı (format farkı yok sayılır); pin ise siparişin
  // ADRESİNE göre seçilir (bkz. geoForCustomer).
  const phones = [...new Set(docs.map((d) => (d.customer as Order["customer"]).phone))];
  const addressBook = await getAddressBook(phones);

  // Bu müşterilerin açık hesapları — kurye kapıda "eski borcu var" uyarısı görsün.
  const openByPhone = await getOpenAccountsByPhone(phones);

  return docs.map((doc) => {
    const customer = doc.customer as Order["customer"];
    // Siparişin kendi pini varsa onu, yoksa müşterinin bu adresine kayıtlı pini.
    const geo = customer.geo ?? geoForCustomer(addressBook, customer);

    return {
      id: doc.id,
      orderNumber: doc.orderNumber,
      items: normalizeOrderItems(doc.items as Order["items"]),
      customer: { ...customer, geo },
      payment: doc.payment as Order["payment"],
      status: doc.status as Order["status"],
      notes: doc.notes ?? undefined,
      subtotal: doc.subtotal,
      discount: (doc.discount as Order["discount"]) ?? undefined,
      deliveryFee: doc.deliveryFee,
      total: doc.total,
      source: (doc.source as Order["source"]) ?? "manual",
      externalRef: doc.externalRef ?? undefined,
      courier:
        (doc as unknown as { courier?: string }).courier ?? undefined,
      customerOpenAccounts: openAccountsExcluding(
        openByPhone.get(customer.phone),
        doc.id,
      ),
      createdAt: (doc as unknown as { createdAt: Date }).createdAt,
      updatedAt: (doc as unknown as { updatedAt: Date }).updatedAt,
    };
  });
}

// Kurye teslim ederken yakalanan GPS konumunu kaydeder:
//  • teslim edilen siparişin kendi kaydına (geçmiş için)
//  • müşteri kaydına (telefon üzerinden) — sonraki siparişlerde pin hazır gelir.
export async function saveDeliveryLocation(
  orderId: string,
  geo: GeoPoint,
): Promise<void> {
  if (
    !Number.isFinite(geo.lat) ||
    !Number.isFinite(geo.lng) ||
    Math.abs(geo.lat) > 90 ||
    Math.abs(geo.lng) > 180
  ) {
    return; // geçersiz koordinat — sessiz geç
  }

  await connectDB();

  const doc = await OrderModel.findOneAndUpdate(
    { id: orderId },
    { $set: { "customer.geo": geo } },
    { returnDocument: "after" },
  ).lean();
  if (!doc) return;

  const customer = (doc as unknown as { customer: Order["customer"] }).customer;
  // Müşterinin İLGİLİ adresine kaydet — o adrese sonraki siparişte pin hazır
  // gelsin. Aynı numaranın başka adresinin pini değişmez.
  await saveAddressGeo(customer, geo);
}

// Kurye bir siparişi üstlenir ("Tüm Paketler"de check'ler). Yarış durumunda
// (iki kurye aynı anda) ilk yazan kazanır: sadece kurye boşsa veya zaten aynı
// kuryedeyse yazılır. Başkası almışsa kim aldığı döner → UI kilitler.
export async function claimOrder(
  orderId: string,
  courier: string,
): Promise<{ ok: boolean; error?: string; takenBy?: string }> {
  try {
    const name = courier.trim();
    if (!name) return { ok: false, error: "Kurye adı gerekli" };
    await connectDB();

    const doc = await OrderModel.findOneAndUpdate(
      {
        id: orderId,
        $or: [
          { courier: { $exists: false } },
          { courier: null },
          { courier: name },
        ],
      },
      { $set: { courier: name } },
      { returnDocument: "after" },
    ).lean();

    if (!doc) {
      // Sipariş ya yok ya da başka kurye üstlenmiş — mevcut sahibini döndür.
      const current = await OrderModel.findOne({ id: orderId })
        .select("courier")
        .lean();
      const takenBy = (current as unknown as { courier?: string })?.courier;
      return {
        ok: false,
        error: takenBy ? `${takenBy} bu paketi aldı` : "Sipariş bulunamadı",
        takenBy: takenBy ?? undefined,
      };
    }

    after(() => notifyOrdersChanged("courier-claimed"));
    return { ok: true };
  } catch (error) {
    console.error("[claimOrder]", error);
    return { ok: false, error: "Paket alınamadı" };
  }
}

// Yanlış üstlenmeyi kuryenin kendisi düzeltir: doğru kurye kilitli satıra basılı
// tutunca paket kendine geçer. Yarış güvenliği: yalnız paket hâlâ `from`
// kuryesindeyse yazılır (arada el değiştirdiyse güncel sahibi döner). Yanlış
// kurye "Yola çıktım"a da basmış olabilir → yola çıkmış paket de devralınabilir.
export async function takeOverOrder(
  orderId: string,
  courier: string,
  from: string,
): Promise<{ ok: boolean; error?: string; takenBy?: string }> {
  try {
    const name = courier.trim();
    if (!name) return { ok: false, error: "Kurye adı gerekli" };
    await connectDB();

    const doc = await OrderModel.findOneAndUpdate(
      { id: orderId, courier: from },
      { $set: { courier: name } },
      { returnDocument: "after" },
    ).lean();

    if (!doc) {
      const current = await OrderModel.findOne({ id: orderId })
        .select("courier")
        .lean();
      const cur = current as unknown as { courier?: string } | null;
      if (!cur) return { ok: false, error: "Sipariş bulunamadı" };
      return { ok: false, error: "Paket el değiştirdi", takenBy: cur.courier };
    }

    after(() => notifyOrdersChanged("courier-taken-over"));
    return { ok: true };
  } catch (error) {
    console.error("[takeOverOrder]", error);
    return { ok: false, error: "Paket devralınamadı" };
  }
}

// Admin panelden kurye atar / değiştirir / kaldırır. Kuryenin self-claim'inden
// farklı olarak yarış koşulu yok — son söz admin'de (yanlış üstlenmeyi düzeltmek,
// işi bırakan kuryenin paketini boşa almak için). courier null → havuza döner.
export async function setOrderCourier(
  orderId: string,
  courier: string | null,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await connectDB();
    const name = courier?.trim();
    const update = name
      ? { $set: { courier: name } }
      : { $unset: { courier: "" } };
    const doc = await OrderModel.findOneAndUpdate({ id: orderId }, update);
    if (!doc) return { ok: false, error: "Sipariş bulunamadı" };
    after(() => notifyOrdersChanged("courier-assigned"));
    return { ok: true };
  } catch (error) {
    console.error("[setOrderCourier]", error);
    return { ok: false, error: "Kurye atanamadı" };
  }
}

// Birden çok boş paketi tek hamlede üstlen ("Hepsini Al"). Tek updateMany + tek
// Pusher bildirimi — eskiden her paket ayrı çağrılıp N kat DB/Pusher yükü çıkıyordu.
// Yalnızca hâlâ boş olanlar yazılır (arada başkası kapmışsa atlanır, çakışmaz).
export async function claimManyOrders(
  orderIds: string[],
  courier: string,
): Promise<{ ok: boolean; error?: string; claimed?: number }> {
  try {
    const name = courier.trim();
    if (!name || orderIds.length === 0) return { ok: true, claimed: 0 };
    await connectDB();

    const res = await OrderModel.updateMany(
      {
        id: { $in: orderIds },
        $or: [{ courier: { $exists: false } }, { courier: null }],
      },
      { $set: { courier: name } },
    );

    if (res.modifiedCount > 0) after(() => notifyOrdersChanged("courier-claimed-bulk"));
    return { ok: true, claimed: res.modifiedCount };
  } catch (error) {
    console.error("[claimManyOrders]", error);
    return { ok: false, error: "Paketler alınamadı" };
  }
}

// Kurye ekranının tek round-trip beslemesi: aktif paketler + çoklu kurye modu
// birlikte döner. Eskiden mod her poll'da AYRI bir sunucu çağrısıyla çekiliyordu;
// artık siparişlerle aynı turda (paralel sorgu) gelir → ekstra gidiş-dönüş yok.
// trendyolOrders: paylaşımlı depodaki Trendyol STORE siparişleri (API'ye
// dokunmaz, sadece Mongo okur). Her poll'da geldiği için tüm kuryeler aynı canlı
// listeyi görür; tazeleme "çek" butonuyla (syncTrendyolCourierPackages) yapılır.
export async function getCourierBoard(): Promise<{
  orders: Order[];
  trendyolOrders: Order[];
  // Yemeksepeti siparişleri (eklentinin yazdığı YemeksepetiOrder'dan, sadece Mongo).
  yemeksepetiOrders: Order[];
  // Migros Yemek siparişleri (webhook ile gelen MigrosOrder). Migros kuryesinin
  // götürdükleri platformDelivery işaretli — kurye ekranı bunları gizler.
  migrosOrders: Order[];
  multiCourierMode: boolean;
  shopLocation: ShopLocation | null;
  shopIban: ShopIban | null;
  // Öncelik etiketi (kurye ekranı) bu hedefe göre hesaplanır.
  deliveryTargetMin: number;
  // Kurye çağır bildirimi Ayarlar'dan açık mı (kapalıysa zil/hatırlatma gizlenir).
  courierCallEnabled: boolean;
  // Sadece açık hesap tahsil etmeye gidilecek görevler (sipariş değil).
  collectionTasks: CollectionTaskView[];
}> {
  const [
    orders,
    trendyolOrders,
    yemeksepetiOrders,
    migrosOrders,
    multiCourierMode,
    shopLocation,
    shopIban,
    deliveryTargetMin,
    courierCallEnabled,
    collectionTasks,
  ] = await Promise.all([
    getCourierOrders(),
    getStoredTrendyolCourierOrders(),
    getActiveYemeksepetiOrders(),
    getActiveMigrosOrders(),
    getMultiCourierMode(),
    getShopLocation(),
    getShopIban(),
    getDeliveryTargetMin(),
    getCourierCallEnabled(),
    getActiveCollectionTasks(),
  ]);
  return {
    orders,
    trendyolOrders,
    yemeksepetiOrders,
    migrosOrders,
    multiCourierMode,
    shopLocation,
    shopIban,
    deliveryTargetMin,
    courierCallEnabled,
    collectionTasks,
  };
}

// Kurye üstlenmeyi bırakır (check'i kaldırır) → sipariş havuza döner. Güvenlik:
// yalnızca paketi alan kurye bırakabilir (başkasının check'ini kaldıramaz).
export async function unclaimOrder(
  orderId: string,
  courier: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const name = courier.trim();
    await connectDB();

    const doc = await OrderModel.findOneAndUpdate(
      { id: orderId, courier: name },
      { $unset: { courier: "" } },
    );
    if (!doc) return { ok: false, error: "Bu paketi sen almamışsın" };

    after(() => notifyOrdersChanged("courier-unclaimed"));
    return { ok: true };
  } catch (error) {
    console.error("[unclaimOrder]", error);
    return { ok: false, error: "Paket bırakılamadı" };
  }
}
