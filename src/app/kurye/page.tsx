"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  MapPin,
  Phone,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Navigation,
  Banknote,
  CreditCard,
  WalletCards,
  Clock,
  ShoppingBag,
  ChevronDown,
  X,
  LocateFixed,
  AlertTriangle,
  Check,
  Package,
  ListChecks,
  Lock,
  UserRound,
  ChevronRight,
  Landmark,
  Copy,
  Send,
  Eye,
  Store,
  Flame,
  Split,
} from "lucide-react";
import {
  getCourierBoard,
  saveDeliveryLocation,
  claimOrder,
  unclaimOrder,
  claimManyOrders,
  takeOverOrder,
} from "@/actions/courier";
import { syncTrendyolCourierPackages } from "@/actions/trendyolCourier";
import {
  isPlatformOrder,
  platformOps,
  splitByPlatform,
  PLATFORM_NAME,
  PLATFORM_HEX,
  PLATFORM_SHORT,
} from "@/lib/orders/platform";
import { getActiveCouriers, type Courier } from "@/actions/couriers";
import { type ShopLocation, type ShopIban } from "@/actions/settings";
import { postJson, wait, type PostResult } from "@/lib/postJson";
import { SplitPaymentSheet } from "@/components/kurye/SplitPaymentSheet";
import {
  CollectionTaskSheet,
  CollectionTaskStrip,
  visibleCollectionTasks,
} from "@/components/kurye/CollectionTasks";
import type { CollectionTaskView } from "@/types";
import { subscribeOrders } from "@/lib/pusher/client";
import { useTrendyolAutoSync } from "@/hooks/useTrendyolAutoSync";
import { orderPriority, type PriorityLevel } from "@/lib/operations";
import { CourierCashBanner } from "@/components/cash/CourierCashBanner";
import {
  useCourierPush,
  PushBanner,
  CourierProfileSheet,
  pushNeedsAttention,
  CourierCallOverlay,
} from "@/components/kurye/CourierPush";
import {
  type Order,
  type GeoPoint,
  type PaymentMethod,
  type PaymentPart,
  type MealCardBrand,
  type CustomerOpenAccounts,
} from "@/types";
import {
  formatCurrency,
  formatCurrencyShort,
  formatRelativeTime,
  haversineMeters,
  formatDistance,
  toLocalPhone,
  toWhatsAppPhone,
  cn,
} from "@/lib/utils";
import { TrendyolAccountBadge } from "@/components/orders/TrendyolAccountBadge";
import { LocationPicker, type LatLng } from "@/components/kurye/LocationPicker";
import { PinReminderSheet } from "@/components/kurye/PinReminderSheet";
import { PoolMapSelect } from "@/components/kurye/PoolMapSelect";
import { PortionBadge } from "@/components/orders/PortionBadge";
import { ItemOptionChips } from "@/components/orders/ItemOptionChips";
import {
  orderStopsByProximity,
  buildGoogleRouteUrl,
  openRouteUrl,
} from "@/lib/kurye/route";
import {
  getRecentDeviceLocation,
  locateOrders,
  warmDeviceLocation,
  type ApproxHit,
} from "@/lib/kurye/geocode";

// Pusher (websocket) anlık güncellemeyi sağlar; bu poll yalnızca emniyet ağı
// (Pusher devre dışıysa / kaçan olay için). Bu yüzden seyrek tutulur. Kopma
// durumları (ekran kilidi, bağlantı kopması) zaten dönüşte ayrıca tazeleniyor.
const REFRESH_MS = 5 * 60_000;
// Odak + görünürlük olayları çoğu zaman birlikte tetiklenir; bu pencere içinde
// ikinci tazeleme atlanır.
const RESUME_THROTTLE_MS = 3_000;

// Kurye adının cihazda saklandığı anahtar — login yok, kurye uygulamayı ilk
// açışında listeden adını seçer, sonra hatırlanır ("değiştir" ile sıfırlanır).
const COURIER_KEY = "kurye:isim";

// Harita hiç GPS/kayıtlı pin yokken bu noktaya ortalanır (kurye oradan kaydırır).
// NEXT_PUBLIC_DEFAULT_LAT/LNG ile bölgene göre ayarlanabilir; varsayılan İstanbul.
const DEFAULT_MAP_CENTER: LatLng = {
  lat: Number(process.env.NEXT_PUBLIC_DEFAULT_LAT) || 41.0082,
  lng: Number(process.env.NEXT_PUBLIC_DEFAULT_LNG) || 28.9784,
};

const PAYMENT_LABEL: Record<
  string,
  { label: string; icon: React.ElementType; tone: string }
> = {
  cash: {
    label: "Nakit",
    icon: Banknote,
    tone: "text-emerald-600 bg-emerald-50",
  },
  card: {
    label: "Kart",
    icon: CreditCard,
    tone: "text-violet-600 bg-violet-50",
  },
  online: {
    label: "Online",
    icon: CreditCard,
    tone: "text-blue-600 bg-blue-50",
  },
  meal_card: {
    label: "Yemek Kartı",
    icon: WalletCards,
    tone: "text-orange-600 bg-orange-50",
  },
  iban: {
    label: "IBAN",
    icon: WalletCards,
    tone: "text-slate-600 bg-slate-100",
  },
};

// Pazaryeri (Trendyol / Yemeksepeti) siparişi online ödenmiş mi (kurye tahsilat
// yapmaz)? Kapıda yemek kartı da "meal_card" olduğundan yönteme değil eşlemedeki
// prepaid işaretine bakılır. İşaretsiz eski kayıtta yalnızca "online" ön ödemeli.
function isTrendyolPrepaid(o: Order): boolean {
  return isPlatformOrder(o) && (o.payment.prepaid ?? o.payment.method === "online");
}

// Pazaryerinde yöntem adının yanına kanal: "Kapıda Nakit" / "Online · Yemek Kartı".
// Kendi siparişlerimizde yalın yöntem adı.
function payLabelFor(o: Order): string | undefined {
  const base = PAYMENT_LABEL[o.payment.method]?.label;
  if (!base || !isPlatformOrder(o)) return base;
  if (isTrendyolPrepaid(o)) return o.payment.method === "online" ? "Online ödendi" : `Online · ${base}`;
  return `Kapıda ${base}`;
}

// Kurye kartındaki ödeme yöntemi chip'lerinin sırası.
const PAYMENT_METHODS: PaymentMethod[] = [
  "cash",
  "card",
  "online",
  "meal_card",
  "iban",
];

// Yemek kartı markaları — kurye "Yemek Kartı" seçince modalde bunlardan birini seçer.
const MEAL_CARD_BRANDS: { value: MealCardBrand; label: string }[] = [
  { value: "multinet", label: "Multinet" },
  { value: "setcard", label: "Setcard" },
  { value: "pluxee", label: "Pluxee" },
  { value: "edenred", label: "Edenred" },
  { value: "tokenflex", label: "Tokenflex" },
  { value: "metropol", label: "Metropol" },
];
const MEAL_CARD_BRAND_LABEL: Record<string, string> = Object.fromEntries(
  MEAL_CARD_BRANDS.map((b) => [b.value, b.label]),
);

// Öncelik etiketi — ses/pop-up yok, sadece renk. Sekme rozeti yalnızca hedef
// aşılınca (late) kırmızıya döner; "soon" rozetin normal rengini bozmaz.
const PRIORITY_BADGE: Partial<Record<PriorityLevel, string>> = {
  late: "bg-rose-500 text-white",
};
const PRIORITY_DOT: Record<PriorityLevel, string> = {
  none: "bg-slate-300",
  soon: "bg-amber-400",
  late: "bg-rose-500",
};

// Siparişin kaç dakikadır beklediği. Kartlarda "12 dk önce" küçük yazısı
// yerine büyük rakamla gösterilir — kurye telefonda ilk bakışta görsün.
function elapsedMin(createdAt: Date | string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000));
}

function elapsedLabel(min: number): string {
  if (min < 60) return `${min} dk`;
  return `${Math.floor(min / 60)} sa ${min % 60} dk`;
}

// Süre rozeti — öncelik etiketiyle birleşik: normal gri, yaklaşan sarı,
// geçmiş kırmızı (+ alev). Dar ekranda ayrı "Öncelikli" etiketine yer yok.
function ElapsedBadge({
  createdAt,
  level,
  className,
}: {
  createdAt: Date | string;
  level: PriorityLevel;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-0.5 text-sm font-bold tabular-nums",
        {
          none: "bg-slate-100 text-slate-700",
          soon: "bg-amber-100 text-amber-800",
          late: "bg-rose-500 text-white",
        }[level],
        className,
      )}
    >
      {level === "none" ? <Clock className="h-3.5 w-3.5" /> : <Flame className="h-3.5 w-3.5" />}
      {elapsedLabel(elapsedMin(createdAt))}
    </span>
  );
}

function fullAddress(o: Order): string {
  return [o.customer.address, o.customer.addressDetail, o.customer.district]
    .filter(Boolean)
    .join(", ");
}

// Kartta gösterilecek sipariş numarası. Trendyol no'su string olup number'a
// sığmadığından orderCode taşınır; varsa onu, yoksa dahili orderNumber'ı göster.
function displayOrderNo(o: Order): string {
  return o.orderCode ?? String(o.orderNumber);
}

// "Ara" düğmesinin tel: bağlantısı. Trendyol müşterinin gerçek numarasını vermez;
// herkes için aynı çağrı merkezi numarası (0212 365 34 03) gelir ve sesli menü
// PIN'i (address.pinCode = sipariş no) tuşlatır. Virgül = telefonun ~2 sn beklemesi;
// bekleme sonrası PIN'i kendisi tuşlar, kurye elle yazmak zorunda kalmaz.
function callHref(o: Order): string {
  const phone = toLocalPhone(o.customer.phone);
  if (o.callPin) return `tel:${phone},,${o.callPin}`;
  return `tel:${phone}`;
}

// Tek durağa Google haritası. Alt bardaki "Git" butonu bunu kullanır.
// PİNLİ: kesin koordinata git AMA üstünde KENDİ etiketimiz (müşteri · adres) görünsün.
// (Çıplak koordinat verince Google, noktayı en yakın işletmeyle etiketliyor — örn.
//  karşıdaki dükkânın adı — kurye "burası değil ki" diye şaşırıyordu. q=lat,lng(Etiket)
//  formatı pini tam yerde gösterir ama etiket bizim metnimiz olur.)
// PİNSİZ: metin adresi (Google geocode eder).
function singleStopMapsUrl(o: Order): string {
  const geo = o.customer.geo;
  if (geo) {
    const label = [o.customer.name, o.customer.address]
      .filter(Boolean)
      .join(" · ")
      .replace(/[()]/g, " ");
    return `https://www.google.com/maps?q=${geo.lat},${geo.lng}(${encodeURIComponent(label)})`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress(o))}`;
}

type PayChoice = { method: PaymentMethod; mealCardBrand?: MealCardBrand };

const PAY_RETRY_DELAYS_MS = [2_000, 5_000, 10_000];

const withPayment = (o: Order, p: PayChoice): Order => ({
  ...o,
  payment: { ...o.payment, method: p.method, mealCardBrand: p.mealCardBrand, split: undefined },
});

// Bölünmüş ödeme etiketi: "Nakit 300 ₺ + Kart 100 ₺"
function splitLabel(parts: PaymentPart[]): string {
  return parts
    .map((p) => `${PAYMENT_LABEL[p.method]?.label ?? p.method} ${formatCurrency(p.amount)}`)
    .join(" + ");
}

// "Teslim edildi" bildirimi — sade: adres — ödeme tipi — Teslim edildi.
// Numara YOK: WhatsApp'ın sohbet seçme ekranı açılır, kurye grubu seçip gönderir.
// (WhatsApp deep-link ile belirli bir gruba doğrudan mesaj atmaya izin vermez.)
// whatsapp:// protokolü → wa.me (WhatsApp Web) yerine doğrudan yüklü UYGULAMAYI açar
// ve özel protokol olduğu için mevcut sayfayı boşaltmaz (kurye listesinde kalırız).
// settledDebt: kurye bu teslimde müşterinin ÖNCEKİ açık hesaplarını da tahsil
// ettiyse (onay ekranındaki "Eski borçları da aldım"), mesaja eklenir ki grupta
// "eski borç da kapandı" net görülsün.
function buildWhatsAppUrl(
  o: Order,
  opts: { openAccount?: boolean; settledDebt?: CustomerOpenAccounts | null } = {},
): string {
  const { openAccount = false, settledDebt = null } = opts;
  const payLabel = openAccount
    ? "AÇIK HESAP (ödeme alınamadı)"
    : o.payment.split && o.payment.split.length > 1
      ? splitLabel(o.payment.split)
      : (payLabelFor(o) ?? "Ödeme");
  // Trendyol siparişi ise grupta net ayrılsın diye başına etiket koy.
  const tag =
    o.source === "trendyol" ? "🛍️ Trendyol · " : o.source === "yemeksepeti" ? "🍽️ Yemeksepeti · " : o.source === "migros" ? "🛵 Migros · " : "";
  let text = `${tag}${fullAddress(o)} — ${payLabel} — Teslim edildi`;
  if (settledDebt && settledDebt.count > 0) {
    text += ` + ${settledDebt.count} eski hesap tahsil edildi (${formatCurrency(settledDebt.total)})`;
  }
  return `whatsapp://send?text=${encodeURIComponent(text)}`;
}

// Toplu üstlenme: kendi siparişler tek çağrıda, her pazaryeri kendi çağrısında
// (paralel). Hepsi başarılıysa true.
async function claimManySplit(list: Order[], courier: string): Promise<boolean> {
  const { own, platform } = splitByPlatform(list);
  const results = await Promise.all([
    own.length ? claimManyOrders(own, courier) : Promise.resolve({ ok: true }),
    ...platform.map((p) => p.ops.claimMany(p.refs, courier)),
  ]);
  return results.every((r) => r.ok);
}

// Mesajı hazır WhatsApp'ı açar. whatsapp:// işletim sistemine devredilir; sayfa
// boşalmaz, yeni sekme açılmaz → kurye listesinde kalırız.
function openWhatsApp(url: string) {
  const a = document.createElement("a");
  a.href = url;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// Teslim edilen ama pini olmayan sipariş için uyarı penceresinin verisi.
// at: teslim anı — kurye kapıdan ayrıldıysa GPS otomatik kaydedilmez.
type PinPrompt = { order: Order; waUrl: string; center: LatLng; at: number; saved: boolean };

const PIN_AT_DOOR_MS = 3 * 60_000;

// IBAN'ı 4'erli gruplayarak okunur biçimde gösterir (TR00 0000 ...). Sadece görsel.
function formatIban(iban: string): string {
  return iban.replace(/(.{4})/g, "$1 ").trim();
}

// Müşteriye gönderilecek IBAN mesajı — tutar + ad soyad + IBAN hazır gelir.
function buildIbanMessage(o: Order, iban: ShopIban): string {
  return [
    `Merhaba, ${o.orderNumber} numaralı siparişinizin tutarı ${formatCurrency(o.total)}.`,
    "Aşağıdaki IBAN'a gönderebilirsiniz:",
    "",
    iban.name,
    formatIban(iban.iban),
  ].join("\n");
}

// Müşterinin numarasına IBAN mesajıyla WhatsApp aç (wa.me — uygulamada o sohbeti açar).
function buildIbanWhatsAppUrl(o: Order, iban: ShopIban): string {
  const phone = toWhatsAppPhone(o.customer.phone);
  const text = buildIbanMessage(o, iban);
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

// GPS konumunu yakala. Başarısızlıkta kullanıcıya gösterilecek somut sebebi döner.
// (Eskiden hata sessizce yutuluyordu; "bazı adresler neden pinlenmiyor" görünmüyordu.)
type GeoResult =
  | { ok: true; geo: { lat: number; lng: number; accuracy?: number } }
  | { ok: false; reason: string };

function geoErrorReason(err: GeolocationPositionError): string {
  return err.code === err.PERMISSION_DENIED
    ? "Konum izni reddedildi — tarayıcı ayarlarından izin ver."
    : err.code === err.POSITION_UNAVAILABLE
      ? "Konum sinyali alınamadı (kapalı alan / GPS kapalı)."
      : err.code === err.TIMEOUT
        ? "Konum zaman aşımına uğradı — açık alanda tekrar dene."
        : "Konum alınamadı.";
}

// Tek bir getCurrentPosition denemesini Promise'e sarar + watchdog ekler.
// Bazı tarayıcılarda izin penceresi yanıtlanmazsa ne başarı ne hata callback'i
// gelir ve `timeout` bu süreyi saymaz → spinner sonsuza kadar takılır. Watchdog
// bunu keser ve sentetik TIMEOUT döndürür ki UI asla kilitlenmesin.
function tryPosition(opts: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      fn();
    };
    const watchdog = setTimeout(
      () =>
        finish(() =>
          reject({
            code: 3,
            PERMISSION_DENIED: 1,
            POSITION_UNAVAILABLE: 2,
            TIMEOUT: 3,
            message: "watchdog timeout",
          } as GeolocationPositionError),
        ),
      (opts.timeout ?? 12000) + 3000,
    );
    navigator.geolocation.getCurrentPosition(
      (pos) => finish(() => resolve(pos)),
      (err) => finish(() => reject(err)),
      opts,
    );
  });
}

// GPS konumunu yakala. İki aşamalı: önce yüksek doğruluk (makul cache toleransıyla),
// zaman aşımı/sinyal yoksa düşük doğruluğa (WiFi/hücre — hızlı döner) düş. Böylece
// kapalı alan / yavaş GPS'te "zaman aşımı" hatası büyük ölçüde önlenir; düşük
// doğruluklu fix zaten amber "düşük doğruluk" olarak işaretlenir.
async function getPosition(): Promise<GeoResult> {
  // Geolocation güvenli bağlam (HTTPS) ister; HTTP'de tarayıcı sessizce reddeder.
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    return {
      ok: false,
      reason:
        "Güvenli bağlantı (HTTPS) gerekli — tarayıcı konuma izin vermiyor.",
    };
  }
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return { ok: false, reason: "Cihaz konum servisini desteklemiyor." };
  }

  // Hızlı tanı: izin kalıcı olarak reddedilmişse 22 sn beklemeden anında bildir.
  try {
    const perm = await navigator.permissions?.query({
      name: "geolocation" as PermissionName,
    });
    if (perm?.state === "denied") {
      return {
        ok: false,
        reason:
          "Konum izni kapalı — adres çubuğundaki kilit/konum simgesinden izin ver (masaüstünde ayrıca Windows konum hizmetinin açık olması gerekir).",
      };
    }
  } catch {
    // permissions API yok/desteklenmiyor — normal akışla devam et.
  }

  const toGeo = (pos: GeolocationPosition): GeoResult => ({
    ok: true,
    geo: {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: Number.isFinite(pos.coords.accuracy)
        ? pos.coords.accuracy
        : undefined,
    },
  });

  // 1) Yüksek doğruluk. maximumAge 15sn: kapıda yeterince taze, ama sıfırdan fix
  //    beklemeye zorlayıp gereksiz timeout üretmez.
  try {
    return toGeo(
      await tryPosition({
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 15000,
      }),
    );
  } catch (e) {
    const err = e as GeolocationPositionError;
    // İzin reddedildiyse ikinci deneme de reddedilir — direkt bildir.
    if (err.code === err.PERMISSION_DENIED) {
      return { ok: false, reason: geoErrorReason(err) };
    }
    // 2) Düşük doğruluk (WiFi/hücre). Hızlı döner; timeout senaryosunu kurtarır.
    //    Sonuç yine accuracy eşiğinden geçer — uzak/çöp konum kaydedilmez.
    try {
      return toGeo(
        await tryPosition({
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 60000,
        }),
      );
    } catch (e2) {
      return {
        ok: false,
        reason: geoErrorReason(e2 as GeolocationPositionError),
      };
    }
  }
}

// Bu doğruluğun (metre) altındaki GPS fix'i "iyi" sayılır → otomatik pinlenir.
// Üstündeyse haritada elle işaretlemeye düşülür (yanlış pin riskini insana bırakma).
const PIN_ACCURACY_WARN = 100;

export default function KuryePage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  // Kurye kimliği (cihazda saklı). null+ready → isim seçme kapısı gösterilir.
  const [courier, setCourier] = useState<string | null>(null);
  const [courierReady, setCourierReady] = useState(false);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  // Kurye çağır bildirimi (Web Push) — panel çağırınca telefon titrer.
  const push = useCourierPush(courier);
  // Ayarlar → Kurye çağır kapalıysa zil ve hatırlatma gizlenir.
  const [courierCallEnabled, setCourierCallEnabled] = useState(false);
  // İsme dokununca açılan profil sheet'i (bildirim aç/kapat + kuryeyi değiştir).
  const [profileOpen, setProfileOpen] = useState(false);
  // Çoklu kurye modu (paneldeki Ayarlar'dan açılır). Kapalıyken tek-kurye sade akış.
  const [multiCourierMode, setMultiCourierMode] = useState(false);
  // Dükkan konumu (Ayarlar'dan pinlenir). Varsa pini olan siparişlerde kuş uçuşu
  // uzaklık gösterilir; yoksa rozet hiç çıkmaz.
  const [shopLocation, setShopLocation] = useState<ShopLocation | null>(null);
  // Dükkan tahsilat IBAN'ı (Ayarlar'dan girilir). "IBAN" ödemede gösterilir/gönderilir.
  const [shopIban, setShopIban] = useState<ShopIban | null>(null);
  // Kurye teslim hedefi (dk, Ayarlar) — "Öncelikli" etiketi buna göre. `now`
  // 30 sn'de bir ilerler ki etiket yeni veri gelmese de zamanla kendiliğinden düşsün.
  const [targetMin, setTargetMin] = useState(35);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  // Sekme: "mine" = Benim Paketlerim (detaylı teslim kartları), "pool" = Tüm
  // Paketler (kısa liste, check'leyerek üstlen).
  const [tab, setTab] = useState<"mine" | "pool">("mine");
  // Üstlenme (claim) yazımı süren siparişler. Satır optimistic güncellendiği
  // için spinner yok; bu küme yalnız aynı satıra çift dokunuşu engeller. Ref:
  // render beklemeden anında görünür (hızlı çift tık da yakalanır) ve birden çok
  // farklı satır aynı anda işaretlenebilir.
  const claimingIds = useRef<Set<string>>(new Set());
  const markClaiming = (id: string, on: boolean) => {
    if (on) claimingIds.current.add(id);
    else claimingIds.current.delete(id);
  };
  // Havuzda devral başarısız olursa kısa uyarı (örn. "Paket el değiştirdi").
  const [claimError, setClaimError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [deliveringId, setDeliveringId] = useState<string | null>(null);
  // "Yola çıktım" (Trendyol manual-shipped) süren sipariş — butonda spinner için.
  const [shippingId, setShippingId] = useState<string | null>(null);
  // Hangi modda kaydediliyor — doğru butonun üzerinde spinner göstermek için.
  const [deliverMode, setDeliverMode] = useState<"paid" | "open" | null>(null);
  const [deliverError, setDeliverError] = useState<string | null>(null);
  // "Eski borçları da aldım" kutucuğu — onay ekranında müşterinin eski açık hesabı
  // varsa görünür; işaretliyse teslimde tüm açık hesapları kapatır.
  const [settleDebt, setSettleDebt] = useState(false);
  // Pinleme durumu — teslimden tamamen ayrı. Kurye kapıda "Konumu Pinle"ye basar.
  const [pinningId, setPinningId] = useState<string | null>(null);
  const [pinErrors, setPinErrors] = useState<Record<string, string>>({});
  // Ödeme yöntemi değiştirme hatası (sipariş bazında) — chip'lerin altında gösterilir.
  const [payErrors, setPayErrors] = useState<Record<string, string>>({});
  // Yemek kartı marka seçme modalı: hangi siparişin markası seçiliyor.
  const [brandOrder, setBrandOrder] = useState<Order | null>(null);
  // Bölünmüş ödeme penceresi açık olan sipariş ("300 nakit + 100 kart").
  const [splitOrder, setSplitOrder] = useState<Order | null>(null);
  // IBAN ödeme modalı: hangi sipariş için IBAN göster/gönder seçiliyor.
  const [ibanOrder, setIbanOrder] = useState<Order | null>(null);
  // IBAN modal görünümü: "menu" = göster/gönder seçimi, "show" = IBAN ekranda.
  const [ibanView, setIbanView] = useState<"menu" | "show">("menu");
  // IBAN modalında "IBAN'ı kopyala" geri bildirimi.
  const [ibanCopied, setIbanCopied] = useState(false);
  // Harita seçici (manuel pinleme): hangi sipariş + harita merkezi.
  const [pickerOrder, setPickerOrder] = useState<Order | null>(null);
  const [pickerCenter, setPickerCenter] = useState<LatLng>(DEFAULT_MAP_CENTER);
  const [pickerSaving, setPickerSaving] = useState(false);
  // Teslimden sonra "konum pinlenmedi" uyarısı (pinsiz kendi siparişlerimiz).
  const [pinPrompt, setPinPrompt] = useState<PinPrompt | null>(null);
  // Havuzdan haritayla toplu seçim (üstlenme) ekranı açık mı.
  const [poolMapOpen, setPoolMapOpen] = useState(false);
  // Teslimat haritası: bu sefer götürülecek partiyi seçip rota al (üstlenme yok).
  const [planMapOpen, setPlanMapOpen] = useState(false);
  // Başlıktaki "Rota" girişiyle açılan alt sheet (tüm rota / haritadan planla).
  const [routeSheetOpen, setRouteSheetOpen] = useState(false);
  // Pazaryeri siparişleri (Trendyol + Yemeksepeti) — load() ile gelir. Trendyol
  // deposunu "çek"/otomatik çekme, Yemeksepeti'yi kasadaki eklenti doldurur.
  const [trendyolOrders, setTrendyolOrders] = useState<Order[]>([]);
  // Sadece tahsilat görevleri (panel "Kuryeyle tahsil et" dedi) — sipariş değil.
  const [collectionTasks, setCollectionTasks] = useState<CollectionTaskView[]>([]);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [collectionMsg, setCollectionMsg] = useState<string | null>(null);
  useTrendyolAutoSync();
  const [trendyolError, setTrendyolError] = useState<string | null>(null);
  // Elle "Yenile" basılınca ikon dönsün diye ayrı bayrak. load() arka plan
  // poll'ünde sessiz çalışır (loading'i değiştirmez); manuel yenilemede görsel
  // geri bildirim için bu gerekir — yoksa "çalışıyor mu?" belli olmuyor.
  const [refreshing, setRefreshing] = useState(false);
  const startX = useRef<number | null>(null);

  // Üstlen/bırak yazımları: sayaç her başlangıç/bitişte artar, pending süren
  // yazım sayısı. load() başladığı andaki sayacı saklar; arada yazım olduysa
  // (ya da hâlâ sürüyorsa) gelen liste bayattır → optimistic durumu EZMESİN diye
  // paket listesi uygulanmaz. Yazım bitince Pusher zaten taze load tetikler.
  const mutationSeq = useRef(0);
  const pendingMutations = useRef(0);
  const beginMutation = () => {
    mutationSeq.current++;
    pendingMutations.current++;
  };
  const endMutation = () => {
    mutationSeq.current++;
    pendingMutations.current--;
  };

  // Seçilen ama sunucuya yazıldığı doğrulanmamış ödeme yöntemleri (sipariş id →
  // seçim). Yazılana kadar tekrar denenir, liste tazelenince ekranda korunur ve
  // teslim isteğiyle birlikte de gider → nakit alınan sipariş "Kart" kapanmaz.
  const unsavedPay = useRef(new Map<string, PayChoice>());
  const payWorkers = useRef(new Map<string, Promise<void>>());

  // Aynı anda birden çok load() uçabilir (poll + Pusher + odak). Geç dönen ESKİ
  // cevap yenisinin üzerine yazmasın — yoksa yeni sipariş listeden düşüyordu.
  const loadSeq = useRef(0);
  const appliedSeq = useRef(0);

  const load = async () => {
    const seq = mutationSeq.current;
    const req = ++loadSeq.current;
    try {
      // Tek round-trip: paketler + çoklu kurye modu + dükkan konumu birlikte gelir.
      // GET ile (server action değil) — action kuyruğunu tıkayıp üstlen/bırak
      // tıklamalarını bekletmesin.
      const res = await fetch("/api/courier/board", { cache: "no-store" });
      if (!res.ok) return;
      const {
        orders: data,
        trendyolOrders: ty,
        yemeksepetiOrders: ys,
        migrosOrders: mg,
        multiCourierMode: mode,
        shopLocation: shop,
        shopIban: iban,
        deliveryTargetMin: target,
        courierCallEnabled: callOn,
        collectionTasks: tasks,
      } = (await res.json()) as Awaited<ReturnType<typeof getCourierBoard>>;
      if (req < appliedSeq.current) return;
      appliedSeq.current = req;
      setCollectionTasks(tasks ?? []);
      if (seq === mutationSeq.current && pendingMutations.current === 0) {
        setOrders(
          data.map((o) => {
            const p = unsavedPay.current.get(o.id);
            return p ? withPayment(o, p) : o;
          }),
        );
        // Liste geldiyse bağlantı var → denemesi tükenmiş seçimleri yeniden yaz.
        for (const id of [...unsavedPay.current.keys()]) {
          if (payWorkers.current.has(id)) continue;
          if (data.some((o) => o.id === id)) startPaymentWorker(id);
          else unsavedPay.current.delete(id); // sipariş kapanmış
        }
        // Trendyol siparişleri artık paylaşımlı depodan gelir → her kuryenin
        // ekranında görünür. Sync (buton) Pusher yaydığı için otomatik tazelenir.
        // Yemeksepeti siparişleri de aynı listeye: ikisi de pazaryeri siparişi,
        // işlemleri kaynağa göre platformOps seçer.
        // Migros: kendi kuryesinin götürdükleri (platformDelivery) burada görünmez.
        setTrendyolOrders([...ty, ...(ys ?? []), ...(mg ?? []).filter((o) => !o.platformDelivery)]);
      }
      setMultiCourierMode(mode);
      setShopLocation(shop);
      setShopIban(iban);
      setTargetMin(target);
      setCourierCallEnabled(callOn !== false);
    } catch {
      // Ağ hatası — sessiz geç; poll / Pusher tekrar dener.
    } finally {
      setLoading(false);
    }
  };

  // Trendyol'dan taze çek → paylaşımlı depoyu güncelle (değiştiyse Pusher ile TÜM
  // kurye ekranlarına yayılır). Dönen liste ekrana YAZILMAZ: Trendyol cevabında
  // "hangi kuryede" bilgisi yok, yazılırsa üstlenilen paketler ekrandan düşüyordu.
  // Ekran paketleri her zaman depodan (load) okur.
  const syncTrendyol = async () => {
    setTrendyolError(null);
    try {
      const res = await syncTrendyolCourierPackages();
      if (!res.ok) setTrendyolError(res.error ?? "Trendyol siparişleri alınamadı");
    } catch {
      setTrendyolError("Trendyol siparişleri alınamadı");
    }
  };

  // "Yenile" butonu: paketleri hemen tazeler, Trendyol çekilince depodan bir kez
  // daha okur (ayrı Trendyol butonu yok). Süre boyunca ikon döner — kurye butonun
  // çalıştığını görür.
  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([load(), syncTrendyol().then(load)]);
    } finally {
      setRefreshing(false);
    }
  };

  // Cihazda kayıtlı kurye adını oku + aktif kurye listesini çek (isim seçici için).
  useEffect(() => {
    try {
      const saved = localStorage.getItem(COURIER_KEY);
      if (saved) setCourier(saved);
    } catch {
      // localStorage erişilemezse isim seçtir.
    }
    setCourierReady(true);
    void getActiveCouriers().then(setCouriers);
  }, []);

  const pickCourier = (name: string) => {
    setCourier(name);
    try {
      localStorage.setItem(COURIER_KEY, name);
    } catch {
      // sessiz geç — bu oturumda state yeterli.
    }
  };

  const changeCourier = () => {
    setCourier(null);
    setTab("mine");
    try {
      localStorage.removeItem(COURIER_KEY);
    } catch {
      // sessiz geç
    }
    void getActiveCouriers().then(setCouriers);
  };

  useEffect(() => {
    void load();
    // Pusher (websocket) BİRİNCİL: değişiklikler anında gelir. Poll yalnızca
    // emniyet ağı (Pusher env yoksa / olay kaçarsa) — bu yüzden seyrek ve sayfa
    // arka plandayken duruyor.
    const poll = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    let lastResume = 0;
    const resumeLoad = () => {
      if (document.hidden || Date.now() - lastResume < RESUME_THROTTLE_MS) return;
      lastResume = Date.now();
      void load();
    };
    const onFocus = resumeLoad;
    window.addEventListener("focus", onFocus);
    // Telefonda ekran kilidi / uygulama değişimi "focus" tetiklemez; geri
    // dönülünce hemen tazele. Arka plandayken gelen Pusher olayları atlandığı
    // için bu olmadan yeni sipariş bir sonraki poll'e kalıyordu.
    const onVisible = resumeLoad;
    document.addEventListener("visibilitychange", onVisible);
    // Pusher patlamasını tek fetch'e indir: kısa bir pencerede gelen birçok olay
    // (örn. toplu durum değişikliği) tek bir yenilemede toplanır → refetch fırtınası yok.
    let burst: ReturnType<typeof setTimeout> | null = null;
    const coalescedLoad = () => {
      if (burst) return;
      burst = setTimeout(() => {
        burst = null;
        if (!document.hidden) void load();
      }, 600);
    };
    const unsubscribe = subscribeOrders(coalescedLoad);
    return () => {
      clearInterval(poll);
      if (burst) clearTimeout(burst);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      unsubscribe();
    };
    // load yalnız ref ve setState kullanır; efekt bir kez kurulur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tüm aktif paketler, en eski ilk sırada (havuz/checklist görünümü).
  // Trendyol siparişleri de havuza katılır → çoklu kurye modunda üstlenilebilir
  // (claim), tek kurye modunda hepsi doğrudan teslimatta görünür.
  const allSorted = useMemo(
    () =>
      [...orders, ...trendyolOrders].sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      ),
    [orders, trendyolOrders],
  );

  // "Teslimat" akışı:
  //  • Çoklu kurye modunda SADECE üstlendiğim paketler (Tüm Paketler'den
  //    check'lediklerim). Boş/havuz paketler buraya karışmaz — onları Tüm
  //    Paketler'den seçerim, seçince buraya düşer.
  //  • Tek kurye modunda AYRIM YOK → tüm aktif paketler görünür. Çoklu moddan
  //    kalan kurye damgaları (Mehmet/Ayşe vb.) yok sayılır ki hiçbir sipariş
  //    "başka kuryede" diye görünmez kalmasın. Damga silinmez; panel/gün sonunda durur.
  // Teslimat listesi: çoklu kurye modunda üstlendiğim paketler (Trendyol dahil,
  // artık claim'e girer); tek kurye modunda tüm aktif paketler. allSorted zaten
  // Trendyol'u içerdiği için ayrı ekleme yok. En eski ilk sırada.
  const sorted = useMemo(
    () =>
      multiCourierMode
        ? allSorted.filter((o) => o.courier === courier)
        : allSorted,
    [allSorted, courier, multiCourierMode],
  );
  const deliverableCount = sorted.length;
  // Başka kuryelerin üstlendiği (bana görünmeyen) paket sayısı — boş durum mesajı.
  const othersCount = allSorted.length - deliverableCount;
  // Havuz = henüz kimsenin üstlenmediği paketler (rozet için).
  const poolCount = useMemo(
    () => allSorted.filter((o) => !o.courier).length,
    [allSorted],
  );
  // Öncelik (sessiz etiket): sekme rozetleri, nokta göstergesi ve kartlar
  // aynı hesaptan beslenir. Rozet, listedeki en acil paketin rengini alır.
  const priorityOf = (o: Order): PriorityLevel =>
    orderPriority(o.createdAt, targetMin, now);
  const worstPriority = (list: Order[]): PriorityLevel =>
    list.reduce<PriorityLevel>((acc, o) => {
      const p = priorityOf(o);
      return p === "late" || acc === "late" ? "late" : p === "soon" ? "soon" : acc;
    }, "none");
  const minePriority = worstPriority(sorted);
  const poolPriority = worstPriority(allSorted.filter((o) => !o.courier));
  // Çoklu kurye modu açıkken üstlenme/checklist görünür; kapalıyken sistem sade
  // kalır: sekme yok, üstlenme yok — tüm paketler doğrudan teslimatta (eski akış).
  const multiCourier = multiCourierMode;
  const visibleTasks = visibleCollectionTasks(collectionTasks, courier, multiCourierMode);
  const activeTab = multiCourier ? tab : "mine";

  // Aktif indeks her zaman geçerli aralıkta kalsın.
  const idx = Math.min(active, Math.max(0, sorted.length - 1));
  const current = sorted[idx];

  // ─── Rota (çoklu durak yol tarifi) ─────────────────────────────────────────
  // Teslimat listemdeki PİNLİ paketleri dükkandan başlayarak yakınlık sırasına
  // diz; ≥2 durak varsa hepsini tek Google Maps linkinde aç. Pinsizler rotaya
  // girmez (koordinatı yok) — sayıları ayrıca uyarı olarak gösterilir.
  const routeStops = useMemo(
    () => sorted.filter((o) => o.customer.geo),
    [sorted],
  );
  const orderedRoute = useMemo(
    () => orderStopsByProximity(routeStops, shopLocation),
    [routeStops, shopLocation],
  );
  // Pinsiz paketler — rota görünümünde geocode'lu yaklaşık durak olur (atılmaz).
  const unpinnedStops = useMemo(
    () => sorted.filter((o) => !o.customer.geo),
    [sorted],
  );
  // Rotaya girebilecek toplam durak (pinli + pinsiz). ≥2 ise rota anlamlı.
  const routableCount = orderedRoute.length + unpinnedStops.length;
  const canRoute = routableCount >= 2;

  // Pinsizleri arka planda konumla (önce sokak hafızası, sonra OSM) — "Tüm rotaya yol tarifi" linkinde
  // koordinat + düz metnin KARIŞIK gitmesi Google Maps uygulamasında bazen
  // bozulup tek durağa düşmesine yol açıyordu; mümkün olanı koordinata çeviriyoruz.
  const [unpinnedGeo, setUnpinnedGeo] = useState<Record<string, ApproxHit>>({});
  // Pinsizler konumlanırken "Tüm rotaya yol tarifi" bekletilir: hazır olmadan
  // basılınca link koordinat + metin KARIŞIK gidiyor, Google uygulaması bunu
  // bozup tek durağa düşürüyordu ("ilk seferde 1 adres, ikincide hepsi" hatası).
  // Konumlama takılırsa kurye sonsuza dek beklemesin diye 8 sn üst sınır.
  const [unpinnedLocating, setUnpinnedLocating] = useState(false);
  const unpinnedKey = unpinnedStops.map((o) => o.id).join(",");
  useEffect(() => {
    if (unpinnedStops.length === 0) {
      setUnpinnedGeo({});
      setUnpinnedLocating(false);
      return;
    }
    let cancelled = false;
    setUnpinnedLocating(true);
    const giveUp = setTimeout(() => {
      if (!cancelled) setUnpinnedLocating(false);
    }, 8000);
    (async () => {
      const found = await locateOrders(unpinnedStops, {
        near: shopLocation
          ? { lat: shopLocation.lat, lng: shopLocation.lng }
          : undefined,
        isCancelled: () => cancelled,
      });
      if (!cancelled) {
        setUnpinnedGeo(found);
        setUnpinnedLocating(false);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(giveUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unpinnedKey]);

  // "Tüm rotaya yol tarifi" linki: geocode'lu pinsizler koordinat olarak,
  // yalnızca gerçekten bulunamayanlar metin olarak eklenir; origin sheet
  // açılınca önceden alınan GPS'tir (bkz. warmDeviceLocation).
  const unpinnedResolved = unpinnedStops
    .filter((o) => unpinnedGeo[o.id])
    .map((o) => unpinnedGeo[o.id]);
  const unpinnedUnresolved = unpinnedStops.filter((o) => !unpinnedGeo[o.id]);
  const openFullRoute = () => {
    if (unpinnedLocating) return;
    setRouteSheetOpen(false);
    openRouteUrl(
      buildGoogleRouteUrl(
        orderedRoute,
        unpinnedResolved,
        unpinnedUnresolved.map(fullAddress),
        // GPS henüz gelmediyse dükkandan başlat: başlangıç boş giden linki
        // ("dir//a/b/c") Google uygulaması ilk seferde tek durağa indiriyordu.
        getRecentDeviceLocation() ?? shopLocation,
      ),
    );
  };
  // Konumu sheet açılınca değil, rota mümkün olur olmaz ısıt — sheet'i açıp
  // hemen basan kuryede GPS ilk tıklamaya yetişmiyordu.
  useEffect(() => {
    if (canRoute || routeSheetOpen) warmDeviceLocation();
  }, [canRoute, routeSheetOpen]);

  const go = (i: number) => {
    setConfirming(false);
    setSettleDebt(false);
    setDeliverError(null);
    setActive(Math.max(0, Math.min(sorted.length - 1, i)));
  };

  // Kaydırma jesti — sola kaydır: sonraki, sağa kaydır: önceki.
  const onSwipeStart = (x: number) => (startX.current = x);
  const onSwipeEnd = (x: number) => {
    if (startX.current == null) return;
    const dx = x - startX.current;
    if (dx < -50) go(idx + 1);
    else if (dx > 50) go(idx - 1);
    startX.current = null;
  };

  // Teslim onayı: ÖNCE durumu sunucuya yazmayı BEKLE, başarılı olunca WhatsApp'ı aç.
  // (Eski akış: WhatsApp'a aynı anda yönlendirip isteği "ateşle-unut" gönderiyordu;
  // mobilde sekme arka plana atılınca istek düşüp sipariş "hazırlanıyor"da kalıyordu.)
  // openAccount=true: ödeme alınamadı → sipariş teslim edilir ama "açık hesap"
  // olarak işaretlenir (sonra /open-accounts sayfasından tahsil edilir).
  const handleDeliver = async (o: Order, openAccount = false) => {
    setDeliveringId(o.id);
    setDeliverMode(openAccount ? "open" : "paid");
    setDeliverError(null);
    // Ödeme alındıysa ve "eski borçları da aldım" işaretliyse müşterinin tüm açık
    // hesaplarını kapat. Açık hesap (ödeme yok) yolunda anlamsız → gönderilmez.
    const settleOpenAccounts =
      !openAccount && settleDebt && !!o.customerOpenAccounts;
    const waUrl = buildWhatsAppUrl(o, {
      openAccount,
      settledDebt: settleOpenAccounts ? o.customerOpenAccounts : null,
    });

    // Pazaryeri siparişi: Trendyol'da API'ye manual-delivered, Yemeksepeti'de
    // kendi kaydımıza teslim. Başarılıysa listeden düşer ve WhatsApp açılır.
    const ops = platformOps(o);
    if (ops) {
      try {
        const res = await ops.deliver(o.externalRef ?? "", courier ?? undefined);
        if (!res.ok) throw new Error(res.error || "Teslim güncellenemedi");
        setTrendyolOrders((prev) => prev.filter((x) => x.id !== o.id));
        setConfirming(false);
        setSettleDebt(false);
        openWhatsApp(waUrl);
      } catch (err) {
        setDeliverError(
          err instanceof Error ? err.message : "Teslim kaydedilemedi.",
        );
      } finally {
        setDeliveringId(null);
        setDeliverMode(null);
      }
      return;
    }

    try {
      const res = await fetch("/api/orders/deliver", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: o.id,
          openAccount,
          settleOpenAccounts,
          // Teslim eden kurye (cihazda seçili isim) — tek-kurye modunda sipariş
          // üstlenilmediği için kim teslim ettiği ancak burada damgalanır.
          courier: courier ?? undefined,
          payment: unsavedPay.current.get(o.id),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.error || "Teslim güncellenemedi");
      }
      if (!payWorkers.current.has(o.id)) unsavedPay.current.delete(o.id);
      // Yazma onaylandı → listeden düş ve WhatsApp UYGULAMASINI aç. Pin yoksa
      // önce uyarı: WhatsApp açılınca kurye bu ekrana dönmeden kapıdan ayrılıyor.
      setOrders((prev) => prev.filter((x) => x.id !== o.id));
      setConfirming(false);
      setSettleDebt(false);
      if (o.customer.geo) openWhatsApp(waUrl);
      else
        setPinPrompt({
          order: o,
          waUrl,
          center: knownCenter(o) ?? DEFAULT_MAP_CENTER,
          at: Date.now(),
          saved: false,
        });
    } catch (err) {
      // Yazma başarısız: sipariş listede kalsın, kurye tekrar denesin.
      setDeliverError(
        // fetch ağ hatası TypeError'dır; tarayıcının İngilizce metnini gösterme.
        err instanceof Error && !(err instanceof TypeError)
          ? err.message
          : "Bağlantı koptu, teslim kaydedilemedi. Tekrar deneyin.",
      );
    } finally {
      setDeliveringId(null);
      setDeliverMode(null);
    }
  };

  // "Yola çıktım" (yalnızca Trendyol, henüz yola çıkmamış paketler): Trendyol'a
  // manual-shipped atar, başarılıysa kartı "yolda"ya çeker → "Teslim" adımı açılır.
  // Cache güncellenip Pusher yayıldığı için diğer kuryeler de günceli görür.
  const handleShipTrendyol = async (o: Order) => {
    setShippingId(o.id);
    setDeliverError(null);
    try {
      const ops = platformOps(o);
      if (!ops) return;
      const res = await ops.ship(o.externalRef ?? "", courier ?? undefined);
      if (!res.ok) {
        setDeliverError(res.error ?? "Yola çıkış kaydedilemedi");
        return;
      }
      setTrendyolOrders((prev) =>
        prev.map((x) =>
          x.id === o.id ? { ...x, status: "on-the-way" } : x,
        ),
      );
    } catch {
      setDeliverError("Yola çıkış kaydedilemedi");
    } finally {
      setShippingId(null);
    }
  };

  const clearPayError = (id: string) =>
    setPayErrors((e) => {
      const next = { ...e };
      delete next[id];
      return next;
    });

  // Bekleyen seçimi sunucuya yazar; koparsa aralıklarla tekrar dener. Sipariş
  // başına tek işçi: hızlı "Kart → Nakit" değişiminde istekler sıra değiştirmez.
  const runPaymentWorker = async (id: string) => {
    let failures = 0;
    for (;;) {
      const next = unsavedPay.current.get(id);
      if (!next) return;
      const res = await postJson<PostResult>("/api/orders/payment", { id, ...next });
      if (res.ok) {
        failures = 0;
        if (unsavedPay.current.get(id) === next) {
          unsavedPay.current.delete(id);
          mutationSeq.current++; // yazımdan önce başlamış liste okuması bayat
          clearPayError(id);
        }
        continue;
      }
      if (unsavedPay.current.get(id) !== next) continue;
      setPayErrors((e) => ({
        ...e,
        [id]: "Bağlantı sorunu: seçim henüz kaydedilmedi, teslim ederken tekrar gönderilecek.",
      }));
      if (failures >= PAY_RETRY_DELAYS_MS.length) return;
      await wait(PAY_RETRY_DELAYS_MS[failures++]);
    }
  };

  const startPaymentWorker = (id: string) => {
    if (payWorkers.current.has(id)) return; // çalışan işçi son seçimi de yazar
    const worker = runPaymentWorker(id).finally(() => payWorkers.current.delete(id));
    payWorkers.current.set(id, worker);
  };

  // Ödeme yöntemini ekranda hemen değiştir, arkada yaz. Tek yer: hem yöntem
  // değişimi hem yemek kartı markası bunu kullanır.
  const savePayment = (o: Order, next: PayChoice) => {
    unsavedPay.current.set(o.id, next);
    setOrders((list) => list.map((x) => (x.id === o.id ? withPayment(x, next) : x)));
    clearPayError(o.id);
    startPaymentWorker(o.id);
  };

  // Kurye kapıda gerçek yöntemi seçer. Yemek kartı → marka seçtirme modalını açar
  // (zaten yemek kartı olsa bile markayı değiştirebilmek için).
  const handleSetPayment = (o: Order, method: PaymentMethod) => {
    if (method === "meal_card") {
      setBrandOrder(o);
      return;
    }
    if (method === "iban") {
      // IBAN seçildi: önce yöntemi kaydet (değişmişse), sonra göster/gönder modalını aç.
      if (o.payment.method !== "iban") {
        savePayment(o, { method, mealCardBrand: undefined });
      }
      setIbanCopied(false);
      setIbanView("menu");
      setIbanOrder(o);
      return;
    }
    if (o.payment.method === method) return;
    savePayment(o, { method, mealCardBrand: undefined });
  };

  // IBAN'ı panoya kopyala (modaldeki "Kopyala" butonu).
  const handleCopyIban = async () => {
    if (!shopIban) return;
    try {
      await navigator.clipboard.writeText(shopIban.iban);
      setIbanCopied(true);
      setTimeout(() => setIbanCopied(false), 2000);
    } catch {
      // Pano erişimi yoksa sessiz geç — kurye ekrandan okuyabilir.
    }
  };

  // IBAN'ı müşterinin WhatsApp'ına gönder (wa.me — uygulamada o sohbeti açar).
  const handleSendIban = (o: Order) => {
    if (!shopIban) return;
    const url = buildIbanWhatsAppUrl(o, shopIban);
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setIbanOrder(null);
  };

  // Bölünmüş ödemeyi kaydet (null → kaldır). Sunucu doğrular; başarılıysa kart
  // yerinde güncellenir ve pencere kapanır, hata mesajı pencerede gösterilir.
  const handleSaveSplit = async (parts: PaymentPart[] | null): Promise<string | null> => {
    const o = splitOrder;
    if (!o) return null;
    // Yarım kalmış yöntem yazımı bölmenin üstüne düşmesin: önce onu durdur.
    const pending = unsavedPay.current.get(o.id);
    unsavedPay.current.delete(o.id);
    await payWorkers.current.get(o.id);
    type SplitResult = PostResult & { method?: PaymentMethod; parts?: PaymentPart[] };
    const res: SplitResult = await postJson<SplitResult>("/api/orders/payment", {
      id: o.id,
      split: parts,
    });
    if (!res.ok) {
      if (pending) savePayment(o, pending);
      return res.error ?? "Ödeme bölünemedi";
    }
    mutationSeq.current++;
    setOrders((list) =>
      list.map((x) =>
        x.id === o.id
          ? {
              ...x,
              payment: {
                ...x.payment,
                ...(res.method ? { method: res.method } : {}),
                split: res.parts,
              },
            }
          : x,
      ),
    );
    clearPayError(o.id);
    setSplitOrder(null);
    return null;
  };

  // Modalden marka seçilince: meal_card + marka olarak kaydet.
  const applyMealCardBrand = (brand: MealCardBrand) => {
    const o = brandOrder;
    if (!o) return;
    setBrandOrder(null);
    savePayment(o, { method: "meal_card", mealCardBrand: brand });
  };

  const clearPinError = (id: string) =>
    setPinErrors((e) => {
      const next = { ...e };
      delete next[id];
      return next;
    });

  // Konumu siparişe + müşteriye kaydet ve kartı anında güncelle.
  const persistPin = async (o: Order, geo: GeoPoint): Promise<boolean> => {
    try {
      await saveDeliveryLocation(o.id, geo);
      setOrders((prev) =>
        prev.map((x) =>
          x.id === o.id ? { ...x, customer: { ...x.customer, geo } } : x,
        ),
      );
      clearPinError(o.id);
      return true;
    } catch {
      setPinErrors((e) => ({
        ...e,
        [o.id]: "Konum kaydedilemedi, tekrar deneyin.",
      }));
      return false;
    }
  };

  // "Tüm Paketler"de bir siparişi üstlen / bırak (check kutusu). Optimistic:
  // satır anında güncellenir, sunucu reddederse (örn. başka kurye kapmış) taze
  // veriyi çekip gerçek duruma döner.
  const toggleClaim = async (o: Order) => {
    if (!courier) return;
    const mine = o.courier === courier;
    // Başka kurye almışsa kilitli — dokunulmaz.
    if (o.courier && !mine) return;

    // Aynı satıra yazım sürerken ikinci dokunuş yok sayılır (çift tık yarışı).
    if (claimingIds.current.has(o.id)) return;

    markClaiming(o.id, true);
    beginMutation();
    const ops = platformOps(o);
    // Optimistic — pazaryeri siparişleri ayrı state'te, kendi siparişler orders'ta.
    const setter = ops ? setTrendyolOrders : setOrders;
    setter((prev) =>
      prev.map((x) =>
        x.id === o.id ? { ...x, courier: mine ? undefined : courier } : x,
      ),
    );
    // Pazaryeri claim'i externalRef ile; kendi siparişler doc id ile.
    const ref = o.externalRef ?? "";
    const res = ops
      ? mine
        ? await ops.unclaim(ref, courier)
        : await ops.claim(ref, courier)
      : mine
        ? await unclaimOrder(o.id, courier)
        : await claimOrder(o.id, courier);
    endMutation();
    markClaiming(o.id, false);
    if (!res.ok) {
      // Çakışma/başarısızlık → sunucudaki gerçek duruma senkronla.
      await load();
    }
  };

  // Başka kuryenin yanlışlıkla üstlendiği paketi devral (kilitli satıra basılı
  // tut). Optimistic; sunucu reddederse (arada el değiştirmiş) uyarı +
  // gerçek duruma senkron.
  const takeOver = async (o: Order) => {
    if (!courier || !o.courier || o.courier === courier) return;
    const from = o.courier;
    if (claimingIds.current.has(o.id)) return;
    markClaiming(o.id, true);
    beginMutation();
    setClaimError(null);
    const ops = platformOps(o);
    const setter = ops ? setTrendyolOrders : setOrders;
    setter((prev) => prev.map((x) => (x.id === o.id ? { ...x, courier } : x)));
    const res = ops
      ? await ops.takeOver(o.externalRef ?? "", courier, from)
      : await takeOverOrder(o.id, courier, from);
    endMutation();
    markClaiming(o.id, false);
    if (!res.ok) {
      setClaimError(res.error ?? "Paket devralınamadı");
      await load();
    }
  };

  // Uyarı birkaç saniye sonra kendiliğinden kaybolur.
  useEffect(() => {
    if (!claimError) return;
    const t = setTimeout(() => setClaimError(null), 4000);
    return () => clearTimeout(t);
  }, [claimError]);

  // Havuzdaki tüm boş paketleri tek dokunuşla üstlen (tek kurye / yoğun gün için).
  // Tek bulk çağrı: sunucuda tek updateMany + tek Pusher bildirimi.
  const claimAll = async () => {
    if (!courier) return;
    const free = allSorted.filter((o) => !o.courier);
    if (free.length === 0) return;
    // Optimistic — hem kendi siparişler hem Trendyol.
    setOrders((prev) => prev.map((x) => (x.courier ? x : { ...x, courier })));
    setTrendyolOrders((prev) =>
      prev.map((x) => (x.courier ? x : { ...x, courier })),
    );
    // Kaynağa göre böl: kendi siparişler doc id, pazaryerleri externalRef.
    beginMutation();
    const ok = await claimManySplit(free, courier);
    endMutation();
    if (!ok) await load(); // çakışma/başarısızlık → gerçek duruma
  };

  // Haritadan seçilen paketleri tek seferde üstlen (optimistic + tek bulk çağrı).
  const claimSelected = async (ids: string[]) => {
    if (!courier || ids.length === 0) return;
    const idSet = new Set(ids);
    // Seçilen id'lerin karşılığı order'lar (kaynak + externalRef için gerekir).
    const picked = allSorted.filter((o) => idSet.has(o.id) && !o.courier);
    setOrders((prev) =>
      prev.map((x) => (idSet.has(x.id) && !x.courier ? { ...x, courier } : x)),
    );
    setTrendyolOrders((prev) =>
      prev.map((x) => (idSet.has(x.id) && !x.courier ? { ...x, courier } : x)),
    );
    beginMutation();
    const ok = await claimManySplit(picked, courier);
    endMutation();
    if (!ok) await load();
  };

  // Hibrit "Konumu Pinle": önce GPS dene. İYİ doğruluk gelirse otomatik kaydet
  // (harita yok). GPS yok / düşük doğruluk olursa haritada elle işaretlemeye düş —
  // yanlış/uzak pin asla sessizce kaydedilmez.
  // fallbackCenter: GPS alınamazsa haritanın açılacağı yer.
  const handlePin = async (o: Order, fallbackCenter?: LatLng) => {
    setPinningId(o.id);
    clearPinError(o.id);
    const res = await getPosition();
    setPinningId(null);

    if (
      res.ok &&
      res.geo.accuracy != null &&
      res.geo.accuracy <= PIN_ACCURACY_WARN
    ) {
      if (await persistPin(o, res.geo)) finishPinPrompt(o); // iyi GPS → tek dokunuş
      return;
    }

    // GPS başarısız / düşük doğruluk / doğruluk bilinmiyor → haritada elle.
    if (!res.ok) {
      setPinErrors((e) => ({
        ...e,
        [o.id]: `${res.reason} Haritadan işaretleyebilirsin.`,
      }));
    }
    const center: LatLng = res.ok
      ? { lat: res.geo.lat, lng: res.geo.lng }
      : (fallbackCenter ?? knownCenter(o) ?? DEFAULT_MAP_CENTER);
    openMap(o, center);
  };

  // Uyarıdaki pin kaydedildi → WhatsApp'a geç. GPS beklenirken dokunuşun izni
  // dolduysa tarayıcı uygulamayı açtırmaz; o zaman pencere WhatsApp düğmesi gösterir.
  const finishPinPrompt = (o: Order) => {
    if (pinPrompt?.order.id !== o.id) return;
    if (navigator.userActivation?.isActive) closePinPrompt();
    else setPinPrompt({ ...pinPrompt, saved: true });
  };

  const closePinPrompt = () => {
    if (!pinPrompt) return;
    openWhatsApp(pinPrompt.waUrl);
    setPinPrompt(null);
  };

  // Teslimden hemen sonra GPS güvenilir; geç basıldıysa kurye yoldadır, yanlış
  // yer kaydedilmesin diye harita açılır ve doğru noktayı kendisi işaretler.
  const pinFromPrompt = () => {
    if (!pinPrompt) return;
    if (Date.now() - pinPrompt.at > PIN_AT_DOOR_MS) openMap(pinPrompt.order, pinPrompt.center);
    else void handlePin(pinPrompt.order, pinPrompt.center);
  };

  // Haritayı aç (hem otomatik fallback hem "haritadan seç" linki kullanır).
  const openMap = (o: Order, center: LatLng) => {
    setPickerCenter(center);
    setPickerOrder(o);
  };

  // Bilinen en iyi nokta: gerçek pin, yoksa tahmini konum (sokak hafızası /
  // harita araması) — pinsizde harita tahmini noktada açılır, kurye onaylar.
  const knownCenter = (o: Order): LatLng | null => {
    if (o.customer.geo) return { lat: o.customer.geo.lat, lng: o.customer.geo.lng };
    const est = unpinnedGeo[o.id];
    return est ? { lat: est.lat, lng: est.lng } : null;
  };

  const openMapManual = (o: Order) => {
    openMap(o, knownCenter(o) ?? DEFAULT_MAP_CENTER);
  };

  // Haritada onaylanan konumu kaydet (elle → accuracy yok, insan-onaylı sayılır).
  const handlePickerConfirm = async (geo: LatLng) => {
    const o = pickerOrder;
    if (!o) return;
    setPickerSaving(true);
    const ok = await persistPin(o, { lat: geo.lat, lng: geo.lng });
    setPickerSaving(false);
    if (!ok) return;
    setPickerOrder(null);
    finishPinPrompt(o);
  };

  // ─── Kimlik kapısı ─────────────────────────────────────────────────────────
  // Cihazda kayıtlı kurye yoksa önce isim seçtir. Liste paneldeki "Ayarlar"dan
  // yönetilir; boşsa kurye admin'e başvurur.
  if (courierReady && !courier) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center bg-linear-to-b from-slate-100 to-slate-200 px-6">
        <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-lg shadow-slate-300/40 ring-1 ring-slate-200">
          <div className="mb-5 flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-lime-500/15 text-2xl">
              🛵
            </span>
            <div>
              <h1 className="text-lg font-bold text-slate-900">Kim teslim ediyor?</h1>
              <p className="text-sm text-slate-500">Adını seç, bu cihazda hatırlanır.</p>
            </div>
          </div>
          {couriers.length === 0 ? (
            <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800 ring-1 ring-amber-200">
              Henüz kurye tanımlı değil. Paneldeki <b>Ayarlar → Kuryeler</b>
              {" "}bölümünden ekleyebilirsin.
            </div>
          ) : (
            <div className="space-y-2">
              {couriers.map((c) => (
                <button
                  key={c.id}
                  onClick={() => pickCourier(c.name)}
                  className="flex w-full items-center gap-3 rounded-2xl bg-slate-50 px-4 py-3.5 text-left font-bold text-slate-800 ring-1 ring-slate-200 transition active:scale-[0.98] hover:bg-slate-100"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-900 text-sm text-white">
                    {c.name.slice(0, 2).toUpperCase()}
                  </span>
                  {c.name}
                  <ChevronRight className="ml-auto h-5 w-5 text-slate-400" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col bg-linear-to-b from-slate-100 to-slate-200">
      {/* Üst başlık — kurye adı + sekmeler (Benim Paketlerim / Tüm Paketler) */}
      <header className="z-20 shrink-0 border-b border-slate-800 bg-slate-900/95 text-white backdrop-blur">
        <div className="mx-auto flex max-w-md items-center justify-between px-4 py-3">
          <button
            onClick={() => setProfileOpen(true)}
            className="flex min-w-0 items-center gap-2.5 rounded-xl py-1 pr-2 text-left transition active:scale-95"
            title="Profil ve bildirimler"
          >
            <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-lime-500/20 text-sm font-bold text-lime-300">
              {courier ? courier.slice(0, 2).toUpperCase() : "🛵"}
              {/* Bildirim kapalıysa kırmızı nokta — profilden açılır. */}
              {courierCallEnabled && pushNeedsAttention(push) && (
                <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-rose-500 ring-2 ring-slate-900" />
              )}
            </span>
            <div className="min-w-0">
              <h1 className="flex items-center gap-1 text-base font-bold leading-tight">
                <span className="truncate">{courier ?? "Teslimat"}</span>
                <UserRound className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              </h1>
              <p className="truncate text-[11px] text-slate-400">
                {courierCallEnabled && push.state === "on" ? "bildirim açık · profil" : "profil için dokun"}
              </p>
            </div>
          </button>
          <div className="flex shrink-0 items-center gap-1.5">
            {/* Gezi rotası tek giriş — teslimat sekmesinde ≥2 durak varsa. Alt sheet
                açar: tüm rotaya yol tarifi / haritadan planla. */}
            {activeTab === "mine" && canRoute && (
              <button
                onClick={() => setRouteSheetOpen(true)}
                aria-label="Rota"
                title="Rota"
                className="relative rounded-full bg-indigo-500/20 p-2.5 text-indigo-300 transition active:scale-90"
              >
                <Navigation className="h-5 w-5 fill-indigo-300" />
                <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-indigo-500 px-1 text-[10px] font-bold text-white">
                  {routableCount}
                </span>
              </button>
            )}
            <button
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              aria-label="Yenile"
              className="rounded-full p-2.5 text-slate-300 transition hover:bg-white/10 active:scale-90 disabled:opacity-60"
            >
              <RefreshCw
                className={cn(
                  "h-5 w-5",
                  (loading || refreshing) && "animate-spin",
                )}
              />
            </button>
          </div>
        </div>

        {/* Sekme çubuğu — yalnızca birden fazla kurye tanımlıysa. Tek kuryede
            sistem sadeleşir, doğrudan teslimat akışı gösterilir. */}
        {multiCourier && (
          <div className="mx-auto flex max-w-md gap-1 px-3 pb-2">
            <button
              onClick={() => setTab("mine")}
              className={cn(
                "flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold transition",
                activeTab === "mine"
                  ? "bg-white text-slate-900"
                  : "bg-white/5 text-slate-300 active:bg-white/10",
              )}
            >
              <Package className="h-4 w-4" />
              Teslimat
              {deliverableCount > 0 && (
                <span
                  className={cn(
                    "grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px]",
                    PRIORITY_BADGE[minePriority] ??
                      (activeTab === "mine" ? "bg-slate-900 text-white" : "bg-lime-500 text-slate-900"),
                  )}
                >
                  {deliverableCount}
                </span>
              )}
            </button>
            <button
              onClick={() => setTab("pool")}
              className={cn(
                "flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold transition",
                activeTab === "pool"
                  ? "bg-white text-slate-900"
                  : "bg-white/5 text-slate-300 active:bg-white/10",
              )}
            >
              <ListChecks className="h-4 w-4" />
              Tüm Paketler
              {poolCount > 0 && (
                <span
                  className={cn(
                    "grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px]",
                    PRIORITY_BADGE[poolPriority] ??
                      (activeTab === "pool" ? "bg-slate-900 text-white" : "bg-amber-400 text-slate-900"),
                  )}
                >
                  {poolCount}
                </span>
              )}
            </button>
          </div>
        )}
      </header>

      {/* Üzerindeki (kasaya teslim edilmemiş) para — eşik aşılınca "Kasaya uğra" */}
      <CourierCashBanner courier={courier} />

      {/* Bildirim kapalıysa hatırlatma; ayar sheet'i; ekran açıkken gelen çağrı. */}
      {courierCallEnabled && (
        <PushBanner push={push} onOpen={() => setProfileOpen(true)} />
      )}
      <CourierProfileSheet
        push={push}
        courier={courier}
        callEnabled={courierCallEnabled}
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        onChangeCourier={changeCourier}
      />
      <CourierCallOverlay push={push} />

      {/* Sadece tahsilat görevleri — iki sekmede de tek ince satır; paket
          sayılarına ve sırasına karışmaz. */}
      <CollectionTaskStrip
        tasks={visibleTasks}
        courier={courier}
        onOpen={(t) => setOpenTaskId(t.id)}
      />
      {/* Sabit konumlu: görev kartı haritadan açıldığında da görünsün. */}
      {collectionMsg && (
        <div
          role="status"
          className="pointer-events-none fixed inset-x-0 top-[max(1rem,env(safe-area-inset-top))] z-1200 mx-auto w-full max-w-md px-4"
        >
          <p className="rounded-xl bg-emerald-600 px-3 py-2 text-center text-sm font-bold text-white shadow-sm">
            {collectionMsg}
          </p>
        </div>
      )}
      <CollectionTaskSheet
        task={collectionTasks.find((t) => t.id === openTaskId) ?? null}
        courier={courier}
        onClose={() => setOpenTaskId(null)}
        onDone={(msg, close) => {
          if (close) setOpenTaskId(null);
          setCollectionMsg(msg);
          setTimeout(() => setCollectionMsg(null), 3500);
          void load();
        }}
      />

      {/* Trendyol çekme geri bildirimi — hata veya "sipariş yok" bilgisi. */}
      {activeTab === "mine" && trendyolError && (
        <div className="mx-auto flex w-full max-w-md items-start gap-2 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Trendyol: {trendyolError}</span>
        </div>
      )}

      {/* Kayan içerik alanı */}
      <main
        className="mx-auto w-full max-w-md flex-1 overflow-y-auto select-none"
        onTouchStart={(e) => onSwipeStart(e.touches[0].clientX)}
        onTouchEnd={(e) => onSwipeEnd(e.changedTouches[0].clientX)}
        onMouseDown={(e) => onSwipeStart(e.clientX)}
        onMouseUp={(e) => onSwipeEnd(e.clientX)}
      >
        {loading && orders.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-400">
            <Loader2 className="h-7 w-7 animate-spin" />
            <p className="text-sm">Paketler yükleniyor…</p>
          </div>
        ) : activeTab === "pool" ? (
          <PoolList
            orders={allSorted}
            courier={courier}
            claimError={claimError}
            onToggle={(o) => void toggleClaim(o)}
            onTakeOver={(o) => void takeOver(o)}
            onClaimAll={() => void claimAll()}
            onOpenMap={() => setPoolMapOpen(true)}
            priorityOf={priorityOf}
          />
        ) : sorted.length === 0 || !current ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div
              className={cn(
                "grid h-16 w-16 place-items-center rounded-full",
                multiCourier && poolCount > 0 ? "bg-slate-200" : "bg-emerald-100",
              )}
            >
              {multiCourier && poolCount > 0 ? (
                <Package className="h-9 w-9 text-slate-500" />
              ) : (
                <CheckCircle2 className="h-9 w-9 text-emerald-500" />
              )}
            </div>
            <div>
              <p className="font-semibold text-slate-700">
                {multiCourier
                  ? poolCount > 0
                    ? "Henüz paket üstlenmedin"
                    : "Sana ait paket yok"
                  : "Teslim edilecek paket yok"}
              </p>
              <p className="text-sm text-slate-500">
                {multiCourier
                  ? poolCount > 0
                    ? `Havuzda ${poolCount} paket var — "Tüm Paketler"den seç.`
                    : "Tüm paketler dağıtıldı 🎉"
                  : "Tüm siparişler teslim edildi 🎉"}
              </p>
            </div>
            {multiCourier && (poolCount > 0 || othersCount > 0) && (
              <button
                onClick={() => setTab("pool")}
                className="mt-1 inline-flex items-center gap-2 rounded-2xl bg-slate-900 px-5 py-3 text-sm font-bold text-white shadow-sm transition active:scale-95"
              >
                <ListChecks className="h-4 w-4" />
                Tüm Paketler
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Konum göstergesi + ok ile gezinme */}
            <div className="flex items-center justify-center gap-4 px-4 py-3">
              <button
                onClick={() => go(idx - 1)}
                disabled={idx === 0}
                aria-label="Önceki"
                className="grid h-8 w-8 place-items-center rounded-full bg-white text-slate-600 shadow-sm ring-1 ring-slate-200 transition active:scale-90 disabled:opacity-30"
              >
                ‹
              </button>
              <span className="text-sm font-bold text-slate-500">
                {idx + 1} / {sorted.length}
              </span>
              <button
                onClick={() => go(idx + 1)}
                disabled={idx === sorted.length - 1}
                aria-label="Sonraki"
                className="grid h-8 w-8 place-items-center rounded-full bg-white text-slate-600 shadow-sm ring-1 ring-slate-200 transition active:scale-90 disabled:opacity-30"
              >
                ›
              </button>
            </div>

            <div className="px-4 pb-4">
              <OrderCard
                key={current.id}
                o={current}
                shopLocation={shopLocation}
                pinning={pinningId === current.id}
                pinError={pinErrors[current.id]}
                payError={payErrors[current.id]}
                onPin={() => void handlePin(current)}
                onPickOnMap={() => openMapManual(current)}
                estimate={unpinnedGeo[current.id]}
                onSetPayment={(m) => void handleSetPayment(current, m)}
                onSplitPayment={() => setSplitOrder(current)}
                priority={priorityOf(current)}
              />
            </div>

            {/* Nokta göstergesi — dokununca o siparişe atla */}
            {sorted.length > 1 && (
              <div className="flex items-center justify-center gap-1.5 pb-4">
                {sorted.map((o, i) => (
                  <button
                    key={o.id}
                    onClick={() => go(i)}
                    aria-label={`Sipariş ${i + 1}`}
                    className={cn(
                      "h-2 rounded-full transition-all",
                      i === idx ? "w-6 bg-slate-900" : cn("w-2", PRIORITY_DOT[priorityOf(o)]),
                    )}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {/* Sabit alt aksiyon barı — yalnızca teslimat akışında, paket varken */}
      {activeTab === "mine" && current && (
        <footer className="z-20 shrink-0 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
          {deliverError && (
            <div className="mx-auto flex max-w-md items-start gap-2 px-3 pt-2 text-sm font-medium text-rose-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{deliverError}</span>
            </div>
          )}
          <div className="mx-auto flex max-w-md items-stretch gap-2.5 p-3">
            {!confirming ? (
              <>
                <a
                  href={callHref(current)}
                  aria-label="Müşteriyi ara"
                  className="flex w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-2xl bg-blue-600 text-white shadow-sm shadow-blue-600/25 transition active:scale-95"
                >
                  <Phone className="h-5 w-5" />
                  <span className="text-[11px] font-semibold">Ara</span>
                </a>
                {/* Bu durağa git — pinliyse kesin koordinat, değilse metin adresi
                    (Google adresten bulur). Pinsizde de çalışır; pinleme kartta. */}
                <a
                  href={singleStopMapsUrl(current)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl bg-slate-900 px-2 py-4 text-base font-bold text-white shadow-sm transition active:scale-[0.98]"
                >
                  <Navigation className="h-5 w-5 fill-white" /> Git
                </a>
                {/* Pazaryeri + henüz yola çıkmamış → önce "Yola çıktım".
                    Yola çıkınca (status on-the-way) normal "Teslim" adımı açılır. */}
                {isPlatformOrder(current) &&
                current.status !== "on-the-way" ? (
                  <button
                    onClick={() => void handleShipTrendyol(current)}
                    disabled={shippingId === current.id}
                    className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-indigo-600 px-2 py-4 text-sm font-bold whitespace-nowrap min-[400px]:gap-2 min-[400px]:text-base text-white shadow-sm shadow-indigo-600/25 transition active:scale-[0.98] disabled:opacity-60"
                  >
                    {shippingId === current.id ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <>
                        <Navigation className="h-5 w-5 shrink-0 fill-white" /> Yola çıktım
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setDeliverError(null);
                      setConfirming(true);
                    }}
                    disabled={deliveringId === current.id}
                    className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-2 py-4 text-base font-bold text-white shadow-sm shadow-emerald-600/25 transition active:scale-[0.98] disabled:opacity-60"
                  >
                    {deliveringId === current.id ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <>
                        <CheckCircle2 className="h-5 w-5" /> Teslim
                      </>
                    )}
                  </button>
                )}
              </>
            ) : (
              <div className="flex w-full flex-col gap-2">
                {/* Pazaryeri: teslim anında ödeme türü belirgin. Kapıda → tutar ve
                    yöntemle "tahsil et" uyarısı; online → tahsilat yok. */}
                {isPlatformOrder(current) &&
                  (isTrendyolPrepaid(current) ? (
                    <div className="flex items-center gap-2 rounded-2xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-200">
                      <CheckCircle2 className="h-5 w-5 shrink-0" />
                      Online ödendi · tahsilat yok
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 rounded-2xl bg-amber-50 px-3 py-3 text-amber-900 ring-2 ring-amber-400">
                      <WalletCards className="h-7 w-7 shrink-0 text-amber-600" />
                      <div className="flex flex-col">
                        <span className="text-lg leading-tight font-extrabold">
                          {formatCurrency(current.total)} TAHSİL ET
                        </span>
                        <span className="text-sm font-semibold text-amber-700">
                          {payLabelFor(current)}
                        </span>
                      </div>
                    </div>
                  ))}
                {/* Eski borç varsa: ödeme alındığında onları da kapatma kutucuğu. */}
                {current.customerOpenAccounts && (
                  <button
                    type="button"
                    onClick={() => setSettleDebt((v) => !v)}
                    disabled={deliveringId === current.id}
                    className={cn(
                      "flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold ring-1 transition disabled:opacity-60",
                      settleDebt
                        ? "bg-emerald-50 text-emerald-800 ring-emerald-300"
                        : "bg-slate-50 text-slate-600 ring-slate-200",
                    )}
                  >
                    <span
                      className={cn(
                        "grid h-5 w-5 shrink-0 place-items-center rounded-md ring-1 transition",
                        settleDebt
                          ? "bg-emerald-600 text-white ring-emerald-600"
                          : "bg-white ring-slate-300",
                      )}
                    >
                      {settleDebt && <Check className="h-3.5 w-3.5" />}
                    </span>
                    Eski borçları da aldım ·{" "}
                    {current.customerOpenAccounts.count} hesap ·{" "}
                    {formatCurrency(current.customerOpenAccounts.total)}
                  </button>
                )}
                <div className="flex items-stretch gap-2.5">
                  <button
                    onClick={() => {
                      setConfirming(false);
                      setSettleDebt(false);
                    }}
                    disabled={deliveringId === current.id}
                    aria-label="Vazgeç"
                    className="flex w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-2xl bg-slate-100 min-[400px]:w-20 text-slate-600 transition active:scale-95 disabled:opacity-50"
                  >
                    <X className="h-5 w-5" />
                    <span className="text-xs font-semibold">Vazgeç</span>
                  </button>
                  {/* İki teslim yolu: ödeme alındı (yeşil) veya alınamadı → açık hesap
                      (amber). Her ikisinde de durum önce sunucuya yazılır, sonra
                      WhatsApp açılır. */}
                  <div className="flex flex-1 flex-col gap-2">
                    <button
                      onClick={() => void handleDeliver(current)}
                      disabled={deliveringId === current.id}
                      className="flex flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl bg-emerald-600 px-2 py-3 text-center text-white shadow-sm shadow-emerald-600/25 transition active:scale-[0.98] disabled:opacity-70"
                    >
                      {deliveringId === current.id && deliverMode === "paid" ? (
                        <span className="flex items-center gap-2 text-base font-bold">
                          <Loader2 className="h-5 w-5 animate-spin" />{" "}
                          Kaydediliyor…
                        </span>
                      ) : (
                        <>
                          <span className="flex items-center gap-1.5 text-sm leading-tight font-bold min-[400px]:gap-2 min-[400px]:text-base">
                            <CheckCircle2 className="h-5 w-5 shrink-0" />{" "}
                            {!isPlatformOrder(current)
                              ? "Ödeme Alındı & Teslim"
                              : isTrendyolPrepaid(current)
                                ? "Teslim Et"
                                : `${formatCurrency(current.total)} Aldım · Teslim`}
                          </span>
                          <span className="text-[11px] leading-tight font-medium text-emerald-100">
                            Teslim kaydedilir, sonra WhatsApp açılır
                          </span>
                        </>
                      )}
                    </button>
                    {/* Açık hesap yolu yalnızca kendi siparişlerimizde — Trendyol
                        siparişleri DB'de olmadığı için açık hesap uygulanmaz. */}
                    {!isPlatformOrder(current) && (
                    <button
                      onClick={() => void handleDeliver(current, true)}
                      disabled={deliveringId === current.id}
                      className="flex items-center justify-center gap-2 rounded-2xl bg-amber-500 px-3 py-2.5 text-center text-sm leading-tight font-bold text-white shadow-sm shadow-amber-500/25 transition active:scale-[0.98] disabled:opacity-70"
                    >
                      {deliveringId === current.id && deliverMode === "open" ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />{" "}
                          Kaydediliyor…
                        </>
                      ) : (
                        <>
                          <WalletCards className="h-4 w-4 shrink-0" />
                          <span>Ödeme Alınamadı · Açık Hesap</span>
                        </>
                      )}
                    </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </footer>
      )}

      {/* Havuzdan haritayla toplu seçim — rotaya uyanları üstlen, kalan havuzda kalsın. */}
      <PoolMapSelect
        open={poolMapOpen}
        orders={allSorted}
        collectionTasks={visibleTasks}
        onOpenTask={setOpenTaskId}
        courier={courier}
        shopLocation={shopLocation}
        onClose={() => setPoolMapOpen(false)}
        onClaim={async (ids) => {
          // Optimistic güncelleme claimSelected'ın ilk adımında yapılır → harita
          // kapanıp "Teslimat"a geçince paketler orada hazır; sunucuyu beklemeyiz.
          const done = claimSelected(ids);
          setPoolMapOpen(false);
          setTab("mine");
          go(0); // ilk pakete geç + yarım kalmış teslim onayını sıfırla
          await done;
        }}
        priorityOf={priorityOf}
      />

      {/* Teslimat haritası — bu sefer götürülecek partiyi seç, doğrudan rota (üstlenme yok). */}
      <PoolMapSelect
        open={planMapOpen}
        orders={sorted}
        collectionTasks={visibleTasks}
        onOpenTask={setOpenTaskId}
        courier={courier}
        shopLocation={shopLocation}
        onClose={() => setPlanMapOpen(false)}
        mode="route"
        priorityOf={priorityOf}
      />

      {/* Rota alt sheet — başlıktaki "Rota" çipi açar. Tek giriş, iki yol:
          tüm rotaya yol tarifi (hepsi) veya haritadan planla/seç. */}
      {routeSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          onClick={() => setRouteSheetOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center gap-2">
              <Navigation className="h-5 w-5 fill-indigo-600 text-indigo-600" />
              <h3 className="text-base font-bold text-slate-900">Rota</h3>
              <button
                onClick={() => setRouteSheetOpen(false)}
                aria-label="Kapat"
                className="ml-auto grid h-8 w-8 place-items-center rounded-full text-slate-400 transition active:scale-90 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-2.5">
              <button
                onClick={openFullRoute}
                disabled={unpinnedLocating}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 py-4 text-base font-bold text-white shadow-sm shadow-indigo-600/25 transition active:scale-[0.98] disabled:opacity-70"
              >
                {unpinnedLocating ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    Adresler hazırlanıyor…
                  </>
                ) : (
                  <>
                    <Navigation className="h-5 w-5 fill-white" />
                    Tüm rotaya yol tarifi ({routableCount})
                  </>
                )}
              </button>
              <button
                onClick={() => {
                  setRouteSheetOpen(false);
                  setPlanMapOpen(true);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-3.5 text-sm font-bold text-indigo-700 ring-1 ring-indigo-200 transition active:scale-[0.98]"
              >
                <MapPin className="h-4 w-4" />
                Haritadan planla / seç
              </button>
            </div>
            {unpinnedStops.length > 0 && (
              <p className="mt-3 flex items-center justify-center gap-1 text-center text-[11px] font-medium text-slate-500">
                <MapPin className="h-3 w-3 shrink-0" />
                {unpinnedStops.length} pinsiz adresi Google adıyla bulacak
              </p>
            )}
          </div>
        </div>
      )}

      {pinPrompt && (
        <PinReminderSheet
          address={fullAddress(pinPrompt.order)}
          saved={pinPrompt.saved}
          pinning={pinningId === pinPrompt.order.id}
          error={pinErrors[pinPrompt.order.id]}
          onPin={pinFromPrompt}
          onPickOnMap={() => openMap(pinPrompt.order, pinPrompt.center)}
          onClose={closePinPrompt}
        />
      )}

      {/* Manuel konum seçici (hibrit fallback + "haritadan seç") */}
      <LocationPicker
        open={!!pickerOrder}
        center={pickerCenter}
        addressLabel={pickerOrder ? fullAddress(pickerOrder) : ""}
        saving={pickerSaving}
        onConfirm={(geo) => void handlePickerConfirm(geo)}
        onCancel={() => setPickerOrder(null)}
      />

      {/* Yemek kartı marka seçici (bottom-sheet) — "Yemek Kartı" seçilince açılır,
          marka seçmeden geçilmez. Böylece hangi kart olduğu net kaydedilir. */}
      {brandOrder && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          onClick={() => setBrandOrder(null)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center gap-2">
              <WalletCards className="h-5 w-5 text-orange-600" />
              <h3 className="text-base font-bold text-slate-900">
                Hangi yemek kartı?
              </h3>
              <button
                onClick={() => setBrandOrder(null)}
                aria-label="Kapat"
                className="ml-auto grid h-8 w-8 place-items-center rounded-full text-slate-400 transition active:scale-90 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {MEAL_CARD_BRANDS.map((b) => {
                const active =
                  brandOrder.payment.method === "meal_card" &&
                  brandOrder.payment.mealCardBrand === b.value;
                return (
                  <button
                    key={b.value}
                    onClick={() => void applyMealCardBrand(b.value)}
                    className={cn(
                      "flex items-center justify-center gap-2 rounded-2xl py-4 text-sm font-bold ring-1 transition active:scale-[0.97]",
                      active
                        ? "bg-orange-500 text-white ring-orange-500"
                        : "bg-white text-slate-700 ring-slate-200 active:bg-slate-50",
                    )}
                  >
                    {active && <Check className="h-4 w-4" />}
                    {b.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {splitOrder && (
        <SplitPaymentSheet
          order={splitOrder}
          onClose={() => setSplitOrder(null)}
          onSave={handleSaveSplit}
        />
      )}

      {/* IBAN ödeme modalı — kurye kapıda "IBAN" seçince açılır.
          İki yol: "Göster" (ekranda büyük + kopyala) veya "Gönder"
          (müşterinin WhatsApp'ına hazır IBAN mesajı). */}
      {ibanOrder && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          onClick={() => setIbanOrder(null)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center gap-2">
              <Landmark className="h-5 w-5 text-sky-600" />
              <h3 className="text-base font-bold text-slate-900">
                IBAN ile ödeme
              </h3>
              <button
                onClick={() => setIbanOrder(null)}
                aria-label="Kapat"
                className="ml-auto grid h-8 w-8 place-items-center rounded-full text-slate-400 transition active:scale-90 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {!shopIban ? (
              // IBAN henüz Ayarlar'dan girilmemiş.
              <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-800 ring-1 ring-amber-200">
                <p className="font-semibold">IBAN tanımlı değil</p>
                <p className="mt-1 text-amber-700">
                  Panelde <b>Ayarlar → Tahsilat IBAN&apos;ı</b> bölümünden IBAN
                  ve ad soyad girince burada görünür.
                </p>
              </div>
            ) : ibanView === "menu" ? (
              // İki seçenek: Göster / Gönder.
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  onClick={() => setIbanView("show")}
                  className="flex flex-col items-center justify-center gap-2 rounded-2xl bg-white py-6 text-sm font-bold text-slate-700 ring-1 ring-slate-200 transition active:scale-[0.97] active:bg-slate-50"
                >
                  <Eye className="h-6 w-6 text-sky-600" />
                  IBAN Göster
                </button>
                <button
                  onClick={() => handleSendIban(ibanOrder)}
                  className="flex flex-col items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-6 text-sm font-bold text-white ring-1 ring-emerald-500 transition active:scale-[0.97]"
                >
                  <Send className="h-6 w-6" />
                  IBAN Gönder
                </button>
              </div>
            ) : (
              // IBAN ekranda — müşteriye göster + kopyala.
              <div>
                <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200">
                  <p className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                    Ad Soyad
                  </p>
                  <p className="mt-0.5 text-base font-bold text-slate-900">
                    {shopIban.name}
                  </p>
                  <p className="mt-3 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                    IBAN
                  </p>
                  <p className="mt-0.5 font-mono text-lg font-bold tracking-wide text-slate-900 select-all">
                    {formatIban(shopIban.iban)}
                  </p>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  <button
                    onClick={() => void handleCopyIban()}
                    className="inline-flex items-center justify-center gap-2 rounded-2xl bg-white py-3.5 text-sm font-bold text-slate-700 ring-1 ring-slate-200 transition active:scale-[0.97] active:bg-slate-50"
                  >
                    {ibanCopied ? (
                      <>
                        <Check className="h-4 w-4 text-emerald-600" /> Kopyalandı
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" /> Kopyala
                      </>
                    )}
                  </button>
                  <button
                    onClick={() => handleSendIban(ibanOrder)}
                    className="inline-flex items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-3.5 text-sm font-bold text-white transition active:scale-[0.97]"
                  >
                    <Send className="h-4 w-4" /> Gönder
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Tutar — kuruş yoksa ",00" yazılmaz (dar ekranda yer kaplamasın).
function money(n: number): string {
  return Number.isInteger(n) ? formatCurrencyShort(n) : formatCurrency(n);
}

// Havuz kartının ikinci adres satırı: daire/kat + semt.
function addressExtra(o: Order): string {
  return [o.customer.addressDetail, o.customer.district].filter(Boolean).join(" · ");
}

// Bu mesafenin (m) altındaki pinli siparişler "yakın" sayılır → aynı gruba düşer.
const CLUSTER_THRESHOLD_M = 800;

// Havuzdaki PİNLİ siparişleri kuş uçuşu yakınlığa göre kümeler (single-linkage,
// union-find). Yalnızca ≥2 üyeli gruplara 1'den başlayan numara verilir; kurye
// "aynı renk = birlikte al" diye tarar. Pinsizler (koordinatsız) kümelenmez.
// Saf matematik — API/maliyet yok. Havuz küçük olduğu için O(n²) sorun değil.
function clusterPoolOrders(orders: Order[]): Record<string, number> {
  const pinned = orders.filter((o) => o.customer.geo);
  const n = pinned.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (
        haversineMeters(pinned[i].customer.geo!, pinned[j].customer.geo!) <=
        CLUSTER_THRESHOLD_M
      ) {
        parent[find(i)] = find(j);
      }
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const arr = groups.get(r);
    if (arr) arr.push(i);
    else groups.set(r, [i]);
  }
  const result: Record<string, number> = {};
  let g = 0;
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    g += 1;
    for (const idx of members) result[pinned[idx].id] = g;
  }
  return result;
}

// Yakın-grup rozet renkleri (grup no'ya göre döner).
const CLUSTER_CHIPS = [
  "bg-sky-100 text-sky-700 ring-sky-200",
  "bg-violet-100 text-violet-700 ring-violet-200",
  "bg-emerald-100 text-emerald-700 ring-emerald-200",
  "bg-orange-100 text-orange-700 ring-orange-200",
  "bg-pink-100 text-pink-700 ring-pink-200",
];

// ─── Tüm Paketler (havuz / checklist) ────────────────────────────────────────
// Bütün aktif paketler alt alta, kısaca: #no · adres · ödeme. Kurye kendi
// aldıklarını check'ler → "Benim Paketlerim"e geçer. Başka kuryenin aldığı satır
// kilitli ve onun adıyla görünür (ikisi aynı paketi almasın). Yanlış alınmışsa
// doğru kurye kilitli satıra HOLD_MS basılı tutarak paketi kendine geçirir.
const HOLD_MS = 800;

function PoolList({
  orders,
  courier,
  claimError,
  onToggle,
  onTakeOver,
  onClaimAll,
  onOpenMap,
  priorityOf,
}: {
  orders: Order[];
  courier: string | null;
  claimError: string | null;
  onToggle: (o: Order) => void;
  onTakeOver: (o: Order) => void;
  onClaimAll: () => void;
  onOpenMap: () => void;
  priorityOf: (o: Order) => PriorityLevel;
}) {
  const freeCount = orders.filter((o) => !o.courier).length;
  // İçeriği açık satırlar — paketi ÜSTLENMEDEN ürünleri görmek için (başka
  // kuryedeki kilitli paket dahil). Satıra dokunmak hâlâ üstlenir; bu ayrı şerit.
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const toggleOpen = (id: string) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // Basılı tutulan kilitli satır — dolan çubuk bununla çizilir.
  const [holdingId, setHoldingId] = useState<string | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdStart = useRef<{ x: number; y: number } | null>(null);

  const cancelHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    holdStart.current = null;
    setHoldingId(null);
  };
  const startHold = (o: Order, x: number, y: number) => {
    cancelHold();
    holdStart.current = { x, y };
    setHoldingId(o.id);
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      holdStart.current = null;
      setHoldingId(null);
      navigator.vibrate?.(60);
      onTakeOver(o);
    }, HOLD_MS);
  };
  // Parmak kayarsa (liste kaydırma / sekme swipe'ı) basılı tutma iptal.
  const moveHold = (x: number, y: number) => {
    const st = holdStart.current;
    if (st && Math.hypot(x - st.x, y - st.y) > 10) cancelHold();
  };
  // Liste kapanırken bekleyen zamanlayıcı kalmasın.
  useEffect(
    () => () => {
      if (holdTimer.current) clearTimeout(holdTimer.current);
    },
    [],
  );
  // Yakın siparişleri kümele → kurye aynı bölgedekileri birlikte üstlensin.
  const clusters = useMemo(() => clusterPoolOrders(orders), [orders]);
  const hasClusters = Object.keys(clusters).length > 0;

  if (orders.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="grid h-16 w-16 place-items-center rounded-full bg-emerald-100">
          <CheckCircle2 className="h-9 w-9 text-emerald-500" />
        </div>
        <p className="font-semibold text-slate-700">Aktif paket yok 🎉</p>
      </div>
    );
  }

  return (
    <div className="space-y-2 px-3 py-3">
      {/* Harita her zaman açılabilir — boş paket yoksa bile hangi paketin ne
          tarafta olduğu görülsün; boş paket varsa rotana uyanları üstlen.
          "Hepsini Al" (yoğun gün / tek kurye) yanına gelir: iki tam genişlik
          buton telefonda listeden önce ekranın dörtte birini yiyordu. */}
      <div className="flex gap-2">
        <button
          onClick={onOpenMap}
          className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl bg-indigo-600 py-2.5 text-sm font-bold text-white shadow-sm shadow-indigo-600/25 transition active:scale-[0.98]"
        >
          <MapPin className="h-4 w-4 shrink-0" />
          <span className="truncate">{freeCount > 0 ? "Haritada Seç" : "Haritada Gör"}</span>
        </button>
        {freeCount > 1 && (
          <button
            onClick={onClaimAll}
            className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl bg-slate-900 py-2.5 text-sm font-bold text-white shadow-sm transition active:scale-[0.98]"
          >
            <ListChecks className="h-4 w-4 shrink-0" />
            <span className="truncate">Hepsini Al ({freeCount})</span>
          </button>
        )}
      </div>

      {/* Yakın-grup ipucu — aynı renk rozetli paketler birbirine yakın. */}
      {hasClusters && (
        <div className="flex items-center gap-2 rounded-2xl bg-indigo-50 px-3.5 py-2.5 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-100">
          <MapPin className="h-4 w-4 shrink-0" />
          Aynı renkli paketler birbirine yakın — birlikte almak rota kazandırır.
        </div>
      )}

      {claimError && (
        <div className="flex items-center gap-2 rounded-2xl bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-100">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {claimError}
        </div>
      )}

      {orders.map((o) => {
        const mine = o.courier === courier;
        const claimedByOther = !!o.courier && !mine;
        const holding = holdingId === o.id;
        const canTakeOver = claimedByOther && !!courier;
        const pay = PAYMENT_LABEL[o.payment.method];
        const group = clusters[o.id];
        const itemCount = o.items.reduce((s, i) => s + i.quantity, 0);
        const itemsOpen = openIds.has(o.id);
        return (
          <div
            key={o.id}
            className={cn(
              "overflow-hidden rounded-2xl ring-1",
              mine
                ? "bg-lime-50 ring-lime-300"
                : claimedByOther
                  ? "bg-slate-50 ring-slate-200"
                  : "bg-white ring-slate-200",
            )}
          >
          <button
            onClick={() => {
              if (!claimedByOther) onToggle(o);
            }}
            // Kilitli satır tıklamaya kapalı ama basılı tutmaya açık (devral).
            // Yazım sürerken de tıklanabilir görünür (optimistic); çift dokunuşu
            // toggleClaim kendisi yok sayar.
            disabled={claimedByOther && !canTakeOver}
            onPointerDown={
              canTakeOver ? (e) => startHold(o, e.clientX, e.clientY) : undefined
            }
            onPointerMove={canTakeOver ? (e) => moveHold(e.clientX, e.clientY) : undefined}
            onPointerUp={canTakeOver ? cancelHold : undefined}
            onPointerLeave={canTakeOver ? cancelHold : undefined}
            onPointerCancel={canTakeOver ? cancelHold : undefined}
            onContextMenu={canTakeOver ? (e) => e.preventDefault() : undefined}
            className={cn(
              "relative flex w-full items-center gap-3 overflow-hidden px-3.5 py-3 text-left transition select-none active:scale-[0.99]",
              claimedByOther && !holding && "opacity-70",
            )}
          >
            {/* Basılı tutma ilerlemesi — dolunca paket bu kuryeye geçer. */}
            {canTakeOver && (
              <span
                aria-hidden
                className="pointer-events-none absolute inset-y-0 left-0 bg-lime-200/70 ease-linear"
                style={{
                  width: holding ? "100%" : "0%",
                  transitionProperty: "width",
                  transitionDuration: holding ? `${HOLD_MS}ms` : "0ms",
                }}
              />
            )}
            {/* Check durumu */}
            <span
              className={cn(
                "relative grid h-6 w-6 shrink-0 place-items-center rounded-lg ring-1 transition",
                mine
                  ? "bg-lime-500 text-white ring-lime-500"
                  : claimedByOther
                    ? "bg-slate-200 text-slate-400 ring-slate-200"
                    : "bg-white ring-slate-300",
              )}
            >
              {/* Spinner yok: tik optimistic olarak ANINDA düşer, sunucu arkada yazar. */}
              {mine ? (
                <Check className="h-4 w-4" />
              ) : claimedByOther ? (
                <Lock className="h-3.5 w-3.5" />
              ) : null}
            </span>

            <div className="relative min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="shrink-0 text-sm font-bold text-slate-900">
                  #{displayOrderNo(o)}
                </span>
                {isPlatformOrder(o) && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold",
                      o.source === "yemeksepeti"
                        ? "bg-pink-100 text-pink-700 ring-1 ring-pink-300"
                        : o.source === "migros"
                          ? "bg-yellow-100 text-yellow-800 ring-1 ring-yellow-300"
                          : "bg-orange-100 text-orange-700 ring-1 ring-orange-300",
                    )}
                  >
                    <span
                      className="rounded px-1 text-[9px] font-extrabold text-white"
                      style={{ background: PLATFORM_HEX[o.source] }}
                    >
                      {PLATFORM_SHORT[o.source]}
                    </span>
                    {PLATFORM_NAME[o.source]}
                  </span>
                )}
                {pay && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold",
                      pay.tone,
                    )}
                  >
                    <pay.icon className="h-3 w-3" />
                    {payLabelFor(o)}
                  </span>
                )}
                {group && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold ring-1",
                      CLUSTER_CHIPS[(group - 1) % CLUSTER_CHIPS.length],
                    )}
                  >
                    <MapPin className="h-3 w-3" />
                    Yakın {group}
                  </span>
                )}
              </div>
              {/* Adres iki satıra kadar tam: tek satırda kesilince kapı no ve
                  semt kayboluyordu. Daire/kat + semt ayrı, sönük satırda. */}
              <p className="mt-1 line-clamp-2 text-sm leading-snug font-semibold text-slate-800">
                {o.customer.address}
              </p>
              {addressExtra(o) && (
                <p className="truncate text-xs text-slate-500">{addressExtra(o)}</p>
              )}
              <p className="mt-1 text-xs font-semibold text-slate-700 tabular-nums">
                {money(o.total)}
              </p>
              {claimedByOther && (
                <p className="mt-1 flex items-start gap-1 text-xs text-slate-500">
                  <Lock className="mt-0.5 h-3 w-3 shrink-0" />
                  <span className="min-w-0">
                    <span className="font-semibold text-slate-700">{o.courier}</span> aldı
                    {canTakeOver && " · almak için basılı tut"}
                  </span>
                </p>
              )}
            </div>
            {/* Süre kendi sütununda: etiketler satırı doldursa da kesilmez */}
            <ElapsedBadge createdAt={o.createdAt} level={priorityOf(o)} className="relative self-start" />
          </button>
          {/* İçerik şeridi — dokununca ürünler açılır; paket üstlenilmez. */}
          <button
            onClick={() => toggleOpen(o.id)}
            aria-expanded={itemsOpen}
            className="flex w-full items-center gap-2 border-t border-slate-200/70 px-3.5 py-2 text-left transition active:bg-slate-100"
          >
            <ShoppingBag className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-xs font-bold text-slate-700">{itemCount} ürün</span>
            <span className="text-xs font-medium text-slate-400">
              {itemsOpen ? "gizle" : "içeriği gör"}
            </span>
            <ChevronDown
              className={cn(
                "ml-auto h-4 w-4 text-slate-400 transition-transform",
                itemsOpen && "rotate-180",
              )}
            />
          </button>
          {itemsOpen && (
            <ul className="space-y-1.5 px-3.5 pb-3">
              {o.items.map((item, i) => (
                <li
                  key={`${o.id}-${i}`}
                  className="flex items-start gap-2.5 rounded-xl bg-white px-2.5 py-2 ring-1 ring-slate-100"
                >
                  <span className="grid h-6 min-w-6 shrink-0 place-items-center rounded-lg bg-slate-900 text-xs font-bold text-white">
                    {item.quantity}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-800">
                      {item.product.name}
                      {item.portion && (
                        <PortionBadge portion={item.portion} className="ml-1.5 align-middle" />
                      )}
                    </p>
                    <ItemOptionChips item={item} className="mt-1" />
                  </div>
                </li>
              ))}
            </ul>
          )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Tek sipariş kartı ───────────────────────────────────────────────────────
function OrderCard({
  o,
  shopLocation,
  pinning,
  pinError,
  onPin,
  onPickOnMap,
  estimate,
  payError,
  onSetPayment,
  onSplitPayment,
  priority,
}: {
  o: Order;
  priority: PriorityLevel;
  shopLocation: ShopLocation | null;
  pinning: boolean;
  pinError?: string;
  payError?: string;
  // Pinsizken "Konumu pinle" (GPS) ve pinliyken "Konumu düzelt" (haritadan) —
  // kart içi küçük aksiyonlar. Navigasyon ("Git") alt barda.
  onPin: () => void;
  onPickOnMap: () => void;
  // Pinsiz siparişin tahmini konumu (sokak hafızası) — dokununca harita bu
  // noktada açılır, kurye onaylayınca gerçek pin olur.
  estimate?: ApproxHit;
  onSetPayment: (method: PaymentMethod) => void;
  onSplitPayment: () => void;
}) {
  // Kısa siparişte ürünler açık gelir — kurye poşeti kapıda kontrol eder;
  // uzun listede kart şişmesin diye kapalı.
  const [itemsOpen, setItemsOpen] = useState(o.items.length <= 3);
  // Ödeme yöntemi düğmeleri yalnız "Değiştir" ile açılır (5 büyük düğme
  // telefonda kartın üçte birini kaplıyordu).
  const [payOpen, setPayOpen] = useState(false);
  // Birleşik tahsilat fişi (bottom-sheet) — açık hesap varsa "Fişi gör" ile açılır.
  const [receiptOpen, setReceiptOpen] = useState(false);
  const debt = o.customerOpenAccounts;
  const pay = PAYMENT_LABEL[o.payment.method];
  const itemCount = o.items.reduce((s, i) => s + i.quantity, 0);
  // Trendyol siparişi: konum API'den gelir (pinleme yok), ödeme Trendyol'da
  // belirlenmiştir (kurye değiştiremez), claim/açık hesap uygulanmaz.
  const isTrendyol = isPlatformOrder(o);
  const isYs = o.source === "yemeksepeti";
  const isMg = o.source === "migros";
  // Online ödenen (kart/yemek kartı online) Trendyol siparişlerinde kurye tahsilat
  // YAPMAZ; kapıda ödemede (nakit/kart/yemek kartı) yapar. Kapıda yemek kartı da
  // "meal_card" olduğundan yönteme değil eşlemedeki prepaid işaretine bakılır.
  // İşaretsiz eski kayıtta yalnızca "online" ön ödemeli sayılır (güvenli taraf).
  const trendyolPrepaid = isTrendyolPrepaid(o);
  // Kapıda toplanacak toplam = bu sipariş + müşterinin eski açık hesapları.
  const grandTotal = o.total + (debt?.total ?? 0);
  // Pinlenmiş konum varsa kesin koordinata git; yoksa metin adresini geocode et.
  const geo = o.customer.geo;
  const hasPin = !!geo;
  const acc = geo?.accuracy;
  const lowAccuracy = acc != null && acc > PIN_ACCURACY_WARN;
  // Dükkana kuş uçuşu uzaklık — yalnızca hem dükkan konumu ayarlı hem müşteri
  // pini varsa hesaplanır (saf matematik, API/maliyet yok). Yol mesafesi değil.
  const distanceLabel =
    shopLocation && geo
      ? formatDistance(haversineMeters(shopLocation, geo))
      : null;
  const detail = [o.customer.addressDetail, o.customer.district]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
    <article className="w-full overflow-hidden rounded-3xl bg-white shadow-lg shadow-slate-300/40 ring-1 ring-slate-200">
      {/* Başlık şeridi — sipariş no + ödeme rozeti + süre.
          # ve saat sabit (shrink-0); uzayabilen tek öğe ödeme rozeti, o da
          küçülüp truncate olur → yemek kartı markası uzun olsa bile satır
          taşmaz, kart yatay bozulmaz. */}
      <div className="flex items-center gap-2 bg-slate-900 px-4 py-3 text-white sm:gap-2.5 sm:px-5">
        <span className="flex min-w-0 shrink items-center gap-2 text-base font-bold sm:text-lg">
          <span
            className={cn(
              "h-5 w-1 shrink-0 rounded-full",
              isYs ? "bg-pink-500" : isMg ? "bg-yellow-400" : isTrendyol ? "bg-orange-400" : "bg-lime-400",
            )}
          />
          <span className="truncate">#{displayOrderNo(o)}</span>
        </span>
        {/* Pazaryeri: kanal renginde kısa etiket (TY / YS / MG) — tam ad dar
            ekranda süre rozetini dışarı itiyordu; iki harf sığar ve renkle
            birlikte kanalı bir bakışta belli eder. */}
        {isTrendyol && (
          <span
            title={PLATFORM_NAME[o.source as keyof typeof PLATFORM_NAME]}
            className="grid h-6 shrink-0 place-items-center rounded-lg px-1.5 text-xs font-extrabold text-white"
            style={{ background: PLATFORM_HEX[o.source as keyof typeof PLATFORM_HEX] }}
          >
            {PLATFORM_SHORT[o.source as keyof typeof PLATFORM_SHORT]}
          </span>
        )}
        <TrendyolAccountBadge account={o.trendyolAccount} />
        {pay && (
          <span
            className={cn(
              "inline-flex min-w-0 items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold",
              // Trendyol: kapıda = amber (para alınacak), online = yeşil.
              isTrendyol
                ? trendyolPrepaid
                  ? "bg-emerald-500/25 text-emerald-200"
                  : "bg-amber-400 text-slate-900"
                : "bg-white/10 text-white",
            )}
          >
            <pay.icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {payLabelFor(o)}
              {o.payment.method === "meal_card" && o.payment.mealCardBrand && (
                <span className="text-orange-300">
                  {" · "}
                  {MEAL_CARD_BRAND_LABEL[o.payment.mealCardBrand]}
                </span>
              )}
            </span>
          </span>
        )}
        {/* "Öncelikli" etiketi + süre tek rozette; ayrı ayrıyken dar
            telefonda süre şeridin dışına itilip kesiliyordu. */}
        <ElapsedBadge
          createdAt={o.createdAt}
          level={priority}
          className={cn("ml-auto", priority === "none" && "bg-white/10 text-white")}
        />
      </div>

      {/* Adres — kartın kahramanı */}
      <div className="px-4 pt-4 sm:px-5 sm:pt-5">
        <div className="flex items-start gap-3">
          <div className="relative grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-rose-50 ring-1 ring-rose-100">
            <MapPin className="h-6 w-6 text-rose-500" />
            {/* Konum durumu rozeti — sadece ikon: yeşil ✓ pinli, amber ✓ düşük
                doğruluk, amber ⚠ henüz pin yok. */}
            {hasPin ? (
              <span
                className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-white shadow-sm"
                title={
                  lowAccuracy ? "Konum pinli (düşük doğruluk)" : "Konum pinli"
                }
              >
                <CheckCircle2
                  className={cn(
                    "h-5 w-5",
                    lowAccuracy ? "text-amber-500" : "text-emerald-500",
                  )}
                />
              </span>
            ) : (
              <span
                className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-white shadow-sm"
                title="Konum henüz pinlenmedi"
              >
                <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="text-lg leading-tight font-extrabold tracking-tight text-slate-900 wrap-break-word sm:text-xl">
              {o.customer.address}
            </p>
            {detail && (
              <p className="mt-1 text-sm font-medium text-slate-500">
                {detail}
              </p>
            )}
            {/* Dükkana uzaklık + konum aksiyonu: pinliyken "düzelt", pinsizken
                "pinle" (GPS). Navigasyon ("Git") alt barda. */}
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {distanceLabel && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-700 ring-1 ring-blue-100">
                  <Navigation className="h-3 w-3 fill-blue-700" />
                  Dükkana {distanceLabel}
                </span>
              )}
              {isTrendyol ? (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold ring-1",
                    isYs
                      ? "bg-pink-50 text-pink-700 ring-pink-100"
                      : isMg
                        ? "bg-yellow-50 text-yellow-800 ring-yellow-100"
                        : "bg-orange-50 text-orange-700 ring-orange-100",
                  )}
                >
                  <Store className="h-3 w-3" /> {PLATFORM_NAME[o.source as keyof typeof PLATFORM_NAME] ?? "Trendyol"} konumu
                </span>
              ) : hasPin ? (
                <button
                  onClick={onPickOnMap}
                  className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-xs font-semibold text-slate-500 ring-1 ring-slate-200 transition active:scale-95"
                >
                  <MapPin className="h-3 w-3" /> Konumu düzelt
                </button>
              ) : (
                <button
                  onClick={onPin}
                  disabled={pinning}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2 py-1 text-xs font-bold text-white shadow-sm transition active:scale-95 disabled:opacity-70"
                >
                  {pinning ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <LocateFixed className="h-3 w-3" />
                  )}
                  {pinning ? "Alınıyor…" : "Konumu pinle"}
                </button>
              )}
              {!isTrendyol && !hasPin && estimate?.fromStreet && (
                <button
                  onClick={onPickOnMap}
                  title="Tahmini konum — haritada kontrol edip onayla"
                  className="inline-flex max-w-full items-center gap-1 rounded-lg border border-dashed border-orange-400 bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-700 transition active:scale-95"
                >
                  <MapPin className="h-3 w-3 shrink-0" />
                  <span className="truncate">Tahmini: {estimate.label}</span>
                </button>
              )}
            </div>
            {pinError && (
              <p className="mt-1.5 text-xs font-medium text-amber-700">
                {pinError}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Sipariş notu — adresin hemen altında: "zili çalmayın" gibi notlar
          kapıya varmadan görülmeli (eskiden kartın en dibindeydi). */}
      {o.notes && (
        <div className="mx-4 mt-3 flex items-start gap-2 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-sm font-semibold text-amber-900 ring-1 ring-amber-200 sm:mx-5">
          <span className="shrink-0">📝</span>
          <span className="min-w-0 wrap-break-word">{o.notes}</span>
        </div>
      )}

      {/* Müşteri + tahsilat. Açık hesap varsa tutar = bu sipariş + eski borç
          (kapıda toplanacak toplam) ve altında fişi açan tek satır görünür. */}
      <div className="mt-4 border-t border-slate-100 px-4 py-4 sm:px-5">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
              Müşteri
            </p>
            <p className="truncate text-base font-bold text-slate-900">
              {o.customer.name}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
              {trendyolPrepaid ? "Online ödendi" : debt ? "Toplam tahsilat" : "Tahsilat"}
            </p>
            <p
              className={cn(
                "text-2xl leading-none font-extrabold tracking-tight tabular-nums",
                trendyolPrepaid ? "text-slate-300 line-through" : "text-slate-900",
              )}
            >
              {money(grandTotal)}
            </p>
          </div>
        </div>

        {/* Açık hesap varsa: birleşik fişi açan kesikli satır. */}
        {debt && (
          <button
            onClick={() => setReceiptOpen(true)}
            className="mt-3 flex w-full items-center justify-between rounded-2xl border border-dashed border-slate-300 px-4 py-2.5 text-left transition active:scale-[0.99]"
          >
            <span className="flex items-center gap-2 text-sm font-medium text-slate-500">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-red-500 text-[10px] font-bold text-white">
                {debt.count}
              </span>
              eski açık hesap dahil
            </span>
            <span className="flex shrink-0 items-center gap-0.5 text-xs font-bold text-slate-600">
              Fişi gör <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>
        )}
      </div>

      {/* Ödeme yöntemi — kurye kapıda gerçek yöntemi seçer; anında kaydedilir.
          Seçili yöntem koyu, diğerleri açık; üstteki başlık rozeti de güncellenir. */}
      <div className="border-t border-slate-100 px-4 py-3 sm:px-5">
        {isTrendyol ? (
          // Trendyol'da ödeme yöntemi sabittir (kurye değiştiremez). Online ödenmiş
          // siparişlerde tahsilat yok; kapıda ödemede yöntem rozette görünür.
          <div className="flex flex-wrap items-center gap-2">
            {pay && (
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold ring-1 ring-slate-200",
                  pay.tone,
                )}
              >
                <pay.icon className="h-4 w-4" />
                {payLabelFor(o)}
                {o.payment.method === "meal_card" && o.payment.mealCardBrand && (
                  <span>· {MEAL_CARD_BRAND_LABEL[o.payment.mealCardBrand]}</span>
                )}
              </span>
            )}
            <span
              className={cn(
                "rounded-lg px-2 py-1 text-xs font-bold",
                trendyolPrepaid
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-amber-50 text-amber-700",
              )}
            >
              {trendyolPrepaid ? "Online ödendi · tahsilat yok" : "Kapıda tahsilat"}
            </span>
          </div>
        ) : (
        <>
        {/* Seçili yöntem tek satır; düğmeler "Değiştir" ile açılır. */}
        <div className="flex items-center gap-2">
          <span className="hidden text-[11px] font-semibold tracking-wide text-slate-400 uppercase min-[400px]:inline">
            Ödeme
          </span>
          {o.payment.split && o.payment.split.length > 1 ? (
            // Bölünmüş ödeme — dokununca bölme penceresi açılır (düzelt/kaldır).
            <button
              onClick={onSplitPayment}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 py-1.5 text-sm font-bold text-slate-800 transition active:scale-95"
            >
              <Split className="h-4 w-4 shrink-0" />
              <span className="truncate">{splitLabel(o.payment.split)}</span>
            </button>
          ) : (
            pay && (
              <span className={cn("inline-flex min-w-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sm font-bold", pay.tone)}>
                <pay.icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{pay.label}</span>
              </span>
            )
          )}
          <button
            onClick={() => setPayOpen((v) => !v)}
            aria-expanded={payOpen}
            className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-xl px-2.5 py-1.5 text-sm font-semibold text-slate-600 ring-1 ring-slate-200 transition active:scale-95"
          >
            {payOpen ? "Kapat" : "Değiştir"}
            <ChevronDown className={cn("h-4 w-4 transition-transform", payOpen && "rotate-180")} />
          </button>
        </div>
        {payOpen && (
        <div className="mt-2.5 grid grid-cols-2 gap-1.5 min-[400px]:grid-cols-3">
          {PAYMENT_METHODS.map((m) => {
            const meta = PAYMENT_LABEL[m];
            const active = !o.payment.split?.length && o.payment.method === m;
            return (
              <button
                key={m}
                onClick={() => {
                  onSetPayment(m);
                  setPayOpen(false);
                }}
                className={cn(
                  "inline-flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-sm font-bold ring-1 transition active:scale-95",
                  active
                    ? "bg-slate-900 text-white ring-slate-900"
                    : "bg-white text-slate-600 ring-slate-200",
                )}
              >
                <meta.icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{meta.label}</span>
              </button>
            );
          })}
          {/* Bölünmüş ödeme: "300 nakit + 100 kart" */}
          <button
            onClick={() => {
              onSplitPayment();
              setPayOpen(false);
            }}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-sm font-bold ring-1 transition active:scale-95",
              o.payment.split?.length
                ? "bg-slate-900 text-white ring-slate-900"
                : "bg-white text-slate-600 ring-slate-200",
            )}
          >
            <Split className="h-4 w-4 shrink-0" />
            <span className="truncate">Böl</span>
          </button>
        </div>
        )}
        {/* Seçili yemek kartı markası + değiştir — modalı yeniden açar. */}
        {o.payment.method === "meal_card" && (
          <button
            onClick={() => onSetPayment("meal_card")}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-orange-50 px-2.5 py-1.5 text-xs font-semibold text-orange-700 ring-1 ring-orange-200 transition active:scale-95"
          >
            <WalletCards className="h-3.5 w-3.5" />
            {o.payment.mealCardBrand
              ? MEAL_CARD_BRAND_LABEL[o.payment.mealCardBrand]
              : "Marka seç"}
            <span className="text-orange-400">· değiştir</span>
          </button>
        )}
        {payError && (
          <p className="mt-2 text-xs font-medium text-rose-600">{payError}</p>
        )}
        </>
        )}
      </div>

      {/* Sipariş içeriği — açılır-kapanır (accordion); varsayılan kapalı */}
      <div className="border-t border-slate-100 bg-slate-50/60">
        <button
          onClick={() => setItemsOpen((v) => !v)}
          aria-expanded={itemsOpen}
          className="flex w-full items-center gap-2 px-4 py-3 text-left transition active:bg-slate-100 sm:px-5"
        >
          <ShoppingBag className="h-4 w-4 text-slate-400" />
          <span className="text-sm font-bold text-slate-700">
            {itemCount} Ürün
          </span>
          <span className="text-xs font-medium text-slate-400">
            {itemsOpen ? "gizle" : "detayı gör"}
          </span>
          <ChevronDown
            className={cn(
              "ml-auto h-5 w-5 text-slate-400 transition-transform",
              itemsOpen && "rotate-180",
            )}
          />
        </button>
        {itemsOpen && (
          <ul className="space-y-1.5 px-4 pb-3 sm:px-5">
            {o.items.map((item, i) => (
              <li
                key={`${o.id}-${i}`}
                className="flex items-start gap-3 rounded-xl bg-white px-3 py-2 ring-1 ring-slate-100"
              >
                <span className="grid h-7 min-w-7 shrink-0 place-items-center rounded-lg bg-slate-900 text-xs font-bold text-white">
                  {item.quantity}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-800">
                    {item.product.name}
                    {item.portion && (
                      <PortionBadge portion={item.portion} className="ml-1.5 align-middle" />
                    )}
                  </p>
                  <ItemOptionChips item={item} className="mt-1" />
                </div>
                <span className="shrink-0 text-sm font-semibold text-slate-500 tabular-nums">
                  {item.complimentary ? "İkram" : money(item.totalPrice)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

    </article>

    {/* Birleşik tahsilat fişi — bu sipariş + eski açık hesaplar tek dökümde.
        Kurye kapıda "neyin parasını topluyorum"u tek ekranda görür. */}
    {debt && (
      <ReceiptSheet
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        o={o}
        debt={debt}
        grandTotal={grandTotal}
      />
    )}
    </>
  );
}

// ─── Birleşik tahsilat fişi (bottom-sheet) ───────────────────────────────────
// Bu siparişin ürünleri (yeşil) + müşterinin eski açık hesapları (kırmızı, her
// biri kendi ürünleriyle), altta sabit duran toplam tahsilat. Açık hesap varken
// karttaki "Fişi gör" satırından açılır.
function ReceiptSheet({
  open,
  onClose,
  o,
  debt,
  grandTotal,
}: {
  open: boolean;
  onClose: () => void;
  o: Order;
  debt: CustomerOpenAccounts;
  grandTotal: number;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40">
      {/* arka plana dokununca kapat */}
      <button
        aria-label="Kapat"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div className="relative flex max-h-[88vh] w-full max-w-md flex-col rounded-t-3xl bg-white shadow-2xl">
        {/* başlık */}
        <div className="shrink-0 px-5 pt-3">
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200" />
          <div className="flex items-center gap-2 pb-3">
            <h3 className="text-base font-bold text-slate-900">
              Tahsilat dökümü
            </h3>
            <span className="truncate text-sm font-medium text-slate-400">
              · {o.customer.name}
            </span>
            <button
              onClick={onClose}
              aria-label="Kapat"
              className="ml-auto grid h-8 w-8 shrink-0 place-items-center rounded-full text-slate-400 transition active:scale-90 hover:bg-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* fiş gövdesi */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5">
          {/* Bölüm: bu sipariş */}
          <div className="flex items-center gap-2 pt-1 pb-2">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="text-xs font-bold tracking-wide text-emerald-700 uppercase">
              Bu sipariş · #{o.orderNumber}
            </span>
            <span className="ml-auto text-sm font-bold tabular-nums text-slate-900">
              {formatCurrency(o.total)}
            </span>
          </div>
          <ul className="space-y-1.5 border-l-2 border-emerald-100 pl-3 text-sm">
            {o.items.map((item, i) => (
              <li
                key={`${o.id}-cur-${i}`}
                className="flex justify-between gap-2 text-slate-600"
              >
                <span>
                  <span className="font-semibold text-slate-800">
                    {item.quantity}×
                  </span>{" "}
                  {item.product.name}
                  {item.portion && (
                    <PortionBadge portion={item.portion} className="ml-1.5 align-middle" />
                  )}
                </span>
                <span className="shrink-0 tabular-nums">
                  {item.complimentary ? "İkram" : formatCurrency(item.totalPrice)}
                </span>
              </li>
            ))}
          </ul>

          {/* Bölüm: eski açık hesap */}
          <div className="mt-5 flex items-center gap-2 pb-2">
            <span className="h-2 w-2 rounded-full bg-red-500" />
            <span className="text-xs font-bold tracking-wide text-red-700 uppercase">
              Eski açık hesap · {debt.count} sipariş
            </span>
            <span className="ml-auto text-sm font-bold tabular-nums text-red-700">
              {formatCurrency(debt.total)}
            </span>
          </div>
          <div className="space-y-3 border-l-2 border-red-100 pl-3">
            {debt.orders.map((d) => (
              <div key={d.id}>
                <div className="flex justify-between gap-2 text-xs font-semibold text-slate-400">
                  <span>
                    #{d.orderNumber} · {formatRelativeTime(d.createdAt)}
                  </span>
                  <span className="tabular-nums">{formatCurrency(d.total)}</span>
                </div>
                <ul className="mt-0.5 space-y-1 text-sm text-slate-600">
                  {d.items.length === 0 ? (
                    <li className="text-xs text-slate-400">Ürün bilgisi yok</li>
                  ) : (
                    d.items.map((item, i) => (
                      <li
                        key={`${d.id}-${i}`}
                        className="flex justify-between gap-2"
                      >
                        <span>
                          <span className="font-semibold text-slate-800">
                            {item.quantity}×
                          </span>{" "}
                          {item.name}
                        </span>
                        <span className="shrink-0 tabular-nums">
                          {formatCurrency(item.totalPrice)}
                        </span>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            ))}
          </div>

          <div className="h-4" />
        </div>

        {/* sabit alt toplam */}
        <div className="shrink-0 border-t border-slate-100 bg-white px-5 py-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <div className="flex items-center justify-between rounded-2xl bg-slate-900 px-4 py-3 text-white">
            <span className="text-sm font-bold text-lime-300">
              Toplam tahsilat
            </span>
            <span className="text-2xl font-extrabold tabular-nums text-lime-300">
              {formatCurrency(grandTotal)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
