"use client";

// Havuzdan/teslimat listesinden HARİTA ile toplu seçim. İki mod:
//  • mode="claim" (çoklu kurye): seçilenleri ÜSTLEN → kendi paketlerine geçir,
//    kalanlar havuzda. Üstlendikten sonra "Yol Tarifi Al" çıkar.
//  • mode="route" (tek kurye / planlama): üstlenme yok; seçilenlere doğrudan
//    "Yol Tarifi" — bu sefer taşıyacağın partiyi seçip Google rotası açarsın.
//
// Pinsiz adresler de haritada gösterilir: açılışta geocode edilip sokak/mahalle
// seviyesinde turuncu (yaklaşık) işaretle çıkar — kurye nerede olduğunu görüp
// rahatça seçer. Kesinlik gerekmez (sadece seçim için); navigasyonu Google yapar.
// Üstte canlı özet (adet · ≈km · ₺) seçtikçe güncellenir.

import { useEffect, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import { X, Check, Loader2, Navigation, AlertTriangle, Flame } from "lucide-react";
import type { CollectionTaskView, Order } from "@/types";
import { dueOf } from "@/components/kurye/CollectionTasks";
import type { ShopLocation } from "@/actions/settings";
import type { PriorityLevel } from "@/lib/operations";
import { cn, formatCurrency, formatDistance, haversineMeters } from "@/lib/utils";
import { isPlatformOrder, PLATFORM_HEX, PLATFORM_NAME, PLATFORM_SHORT } from "@/lib/orders/platform";
import {
  buildGoogleRouteUrl,
  openRouteUrl,
  orderStopsByProximity,
} from "@/lib/kurye/route";
import {
  getRecentDeviceLocation,
  locateOrders,
  warmDeviceLocation,
  type ApproxHit,
} from "@/lib/kurye/geocode";

// Bu sayının üstünde seçimde nazik uyarı (motorla taşıma + Google ~10 durak sınırı).
const CAPACITY_WARN = 7;

const PIN_SEL = `<div style="transform:translate(-50%,-50%);display:grid;place-items:center;width:28px;height:28px;border-radius:9999px;background:#16a34a;color:#fff;border:2px solid #fff;box-shadow:0 2px 4px rgba(0,0,0,.35)"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></div>`;
const PIN_FREE = `<div style="transform:translate(-50%,-50%);width:22px;height:22px;border-radius:9999px;background:#fff;border:3px solid #4f46e5;box-shadow:0 2px 4px rgba(0,0,0,.3)"></div>`;
const PIN_FREE_APPROX = `<div style="transform:translate(-50%,-50%);width:22px;height:22px;border-radius:9999px;background:#fff;border:3px dashed #d97706;box-shadow:0 2px 4px rgba(0,0,0,.3)"></div>`;
// Konumu hiç bulunamayan pinsiz — göstermelik olarak dükkan çevresine konur.
// Gri "?" → "yeri kesin değil, seçebilirsin ama konum güvenilmez" sinyali.
const PIN_UNKNOWN = `<div style="transform:translate(-50%,-50%);display:grid;place-items:center;width:22px;height:22px;border-radius:9999px;background:#fff;border:3px dashed #94a3b8;color:#64748b;font:700 12px/1 system-ui,sans-serif;box-shadow:0 2px 4px rgba(0,0,0,.3)">?</div>`;
// Kuryedeki paket: köşeli kare + kuryenin baş harfleri, kurye renginde.
// Kare şekli → "bu seçilemez, zaten birinde" (seçilebilir pinler yuvarlak).
function courierPin(color: string, initials: string): string {
  return `<div style="transform:translate(-50%,-50%);display:grid;place-items:center;width:24px;height:24px;border-radius:7px;background:${color};color:#fff;border:2px solid #fff;font:800 9px/1 system-ui,sans-serif;letter-spacing:-.02em;box-shadow:0 2px 4px rgba(0,0,0,.35)">${escapeHtml(initials)}</div>`;
}

// Kurye renkleri — seçim yeşili, bizim indigo ve pazaryeri turuncu/pembe/sarısıyla
// karışmayacak tonlar. "Sen" her zaman lime (kendi paketin hemen ayrılsın).
const MY_COLOR = "#65a30d";
const COURIER_PALETTE = [
  "#0891b2", // cyan
  "#7c3aed", // mor
  "#b91c1c", // koyu kırmızı
  "#1d4ed8", // mavi
  "#0d9488", // turkuaz
  "#92400e", // kahve
  "#c026d3", // fuşya
  "#475569", // gri-mavi
];

// Adın kendisinden renk sırası → aynı kurye her gün aynı renk (ezberlenir).
function nameHash(name: string): number {
  let h = 0;
  for (const ch of name.toLocaleLowerCase("tr-TR")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

// Ekrandaki kuryelere renk dağıt: önce adın kendi rengi; o an başka kuryede
// kullanılıyorsa sıradaki boş renk (aynı ekranda iki kurye aynı renk olmasın).
function assignCourierColors(names: string[], me: string | null): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<number>();
  for (const n of [...names].sort((a, b) => a.localeCompare(b, "tr"))) {
    if (n === me) {
      out.set(n, MY_COLOR);
      continue;
    }
    let i = nameHash(n) % COURIER_PALETTE.length;
    for (let k = 0; k < COURIER_PALETTE.length && used.has(i); k++) {
      i = (i + 1) % COURIER_PALETTE.length;
    }
    used.add(i);
    out.set(n, COURIER_PALETTE[i]);
  }
  return out;
}

// "Ali Kaya" → "AK", "Mehmet" → "ME".
function courierInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const raw =
    parts.length >= 2 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? "?").slice(0, 2);
  return raw.toLocaleUpperCase("tr-TR");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
const PIN_SHOP = `<div style="transform:translate(-50%,-50%);display:grid;place-items:center;width:28px;height:28px;border-radius:9999px;background:#0f172a;color:#fff;border:2px solid #fff;box-shadow:0 2px 4px rgba(0,0,0,.35)"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 7l2-4h16l2 4"/><path d="M4 7v13h16V7"/><path d="M9 20v-6h6v6"/></svg></div>`;

// Pazaryeri paketi: kanal renginde dolu iğne + içinde kısa etiket (TY / YS / MG)
// → haritada hangisi Trendyol hangisi Yemeksepeti bir bakışta görünür. Konum
// yaklaşıksa kenar kesik çizgi.
function platformPin(o: Order, approx: boolean): string | null {
  if (!isPlatformOrder(o)) return null;
  const bg = PLATFORM_HEX[o.source];
  const border = approx ? "2px dashed #fff" : "2px solid #fff";
  return `<div style="transform:translate(-50%,-50%);display:grid;place-items:center;width:26px;height:26px;border-radius:9999px;background:${bg};color:#fff;border:${border};font:800 10px/1 system-ui,sans-serif;letter-spacing:-.02em;box-shadow:0 2px 4px rgba(0,0,0,.35)">${PLATFORM_SHORT[o.source]}</div>`;
}

// Öncelikli paket pini: dış halka (sarı = hedefe az kaldı, kırmızı = hedef aşıldı).
const PRIORITY_RING: Record<PriorityLevel, string | null> = {
  none: null,
  soon: "#f59e0b",
  late: "#f43f5e",
};
function withPriorityRing(html: string, level: PriorityLevel): string {
  const ring = PRIORITY_RING[level];
  return ring ? html.replace("box-shadow:", `box-shadow:0 0 0 3px ${ring},`) : html;
}

// Liste satırında en fazla bu kadar ürün; fazlası "+N ürün daha" (satır uzamasın).
const MAX_ROW_ITEMS = 3;

// "2× Adana (0.5 Porsiyon)" — haritada paketin içeriği bir bakışta görünsün.
function itemLabel(i: Order["items"][number]): string {
  const portion = i.portion && i.portion.size !== "full" ? ` (${i.portion.label})` : "";
  return `${i.quantity}× ${i.product.name}${portion}`;
}

// Tahsilat yeri: noktanın ÜSTÜNDE duran mor çerçeveli tutar etiketi. Yuvarlak
// paket iğnesine benzemez (seçilmez). Konum yaklaşıksa kenar kesik çizgi.
function taskPin(t: CollectionTaskView, approx: boolean): string {
  const amount = `₺${Math.round(dueOf(t)).toLocaleString("tr-TR")}`;
  return `<div style="position:absolute;left:0;bottom:12px;transform:translateX(-50%);padding:3px 7px;border-radius:9px;background:#fff;border:2px ${approx ? "dashed" : "solid"} #7c3aed;color:#5b21b6;font:800 12px/1.2 system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.3)">${amount}</div><div style="position:absolute;left:-4px;top:-4px;width:8px;height:8px;border-radius:9999px;background:#7c3aed;border:1px solid #fff"></div>`;
}

function shortAddr(o: Order): string {
  return [o.customer.address, o.customer.district].filter(Boolean).join(", ");
}
function fullTextAddress(o: Order): string {
  return [o.customer.address, o.customer.addressDetail, o.customer.district]
    .filter(Boolean)
    .join(", ");
}

export function PoolMapSelect({
  open,
  orders,
  courier,
  shopLocation,
  onClose,
  onClaim,
  mode = "claim",
  priorityOf,
  collectionTasks,
  onOpenTask,
}: {
  open: boolean;
  orders: Order[];
  courier: string | null;
  shopLocation: ShopLocation | null;
  onClose: () => void;
  // claim modunda zorunlu — seçilen id'leri üstlenir. route modunda kullanılmaz.
  onClaim?: (ids: string[]) => Promise<void>;
  mode?: "claim" | "route";
  // Kurye ekranıyla aynı öncelik hesabı — pinlere halka, listeye etiket.
  priorityOf?: (o: Order) => PriorityLevel;
  // Sadece tahsilat yerleri — bilgi amaçlı: seçime, üstlenmeye, rotaya girmez.
  collectionTasks: CollectionTaskView[];
  onOpenTask: (id: string) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Haritada son dokunulan paket → listedeki satırı kısa süre parlar.
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [approxCoords, setApproxCoords] = useState<Record<string, ApproxHit>>({});
  const [geocoding, setGeocoding] = useState(false);
  // Ekran açılınca GPS'i önceden al — yol tarifi tıklamasında hazır olsun
  // (bkz. warmDeviceLocation).
  useEffect(() => {
    if (open) warmDeviceLocation();
  }, [open]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const LRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const layerRef = useRef<any>(null);
  // Tahsilat etiketleri ayrı katmanda: gizle/göster paket iğnelerini yeniden çizmez.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const taskLayerRef = useRef<any>(null);
  const roRef = useRef<ResizeObserver | null>(null);
  const [showTasks, setShowTasks] = useState(true);
  const [taskApprox, setTaskApprox] = useState<Record<string, ApproxHit>>({});

  // Seçilebilir küme: claim → havuzdaki boşlar; route → tüm gelen paketler (üstlenme yok).
  const selectable =
    mode === "claim" ? orders.filter((o) => !o.courier) : orders;
  const selPinned = selectable.filter((o) => o.customer.geo);
  const selPinless = selectable.filter((o) => !o.customer.geo);
  // Üstlenilmiş paketler — yalnızca claim modunda bağlam (seçilemez): başka
  // kuryedekiler kendi renginde baş harfli kare, bendekiler yeşil. Böylece hiç boş paket olmasa da harita
  // "hangi paket ne tarafta" görünümü olarak kullanılabilir.
  const taken =
    mode === "claim" ? orders.filter((o) => !!o.courier) : [];
  const takenPinless = taken.filter((o) => !o.customer.geo);

  // Harita merkezi — dükkan, yoksa ilk pinli, yoksa İstanbul. Konumu bulunamayan
  // pinsizlerin "göstermelik" yerleştirileceği referans.
  const mapCenter = shopLocation ??
    selPinned[0]?.customer.geo ?? { lat: 41.0082, lng: 28.9784 };

  // Geocode hiç tutmayan pinsizler: haritada kaybolmasın diye dükkan çevresine
  // küçük bir halka şeklinde (üst üste binmesin) göstermelik konur. Konum güvenilmez
  // (gri "?"), ama kurye tüm siparişleri görüp seçebilir.
  const isUnlocated = (o: Order) => !o.customer.geo && !approxCoords[o.id];
  const unlocated = selPinless.filter((o) => isUnlocated(o));
  const fallbackById = new Map<string, { lat: number; lng: number }>();
  const RING = 0.0009; // ~90-100 m
  unlocated.forEach((o, i) => {
    const ang = (i / Math.max(1, unlocated.length)) * Math.PI * 2;
    fallbackById.set(o.id, {
      lat: mapCenter.lat + RING * Math.cos(ang),
      lng: mapCenter.lng + RING * Math.sin(ang),
    });
  });

  // Bir paketin harita koordinatı: pinli → kendi; pinsiz → geocode; o da yoksa
  // dükkan çevresi göstermelik. Böylece TÜM siparişler haritada görünür/seçilebilir.
  const coordOf = (o: Order): { lat: number; lng: number } | null => {
    if (o.customer.geo) return { lat: o.customer.geo.lat, lng: o.customer.geo.lng };
    const a = approxCoords[o.id];
    if (a) return { lat: a.lat, lng: a.lng };
    return fallbackById.get(o.id) ?? null;
  };
  const onMapStops = selectable.filter((o) => coordOf(o));
  // Bağlam paketleri yalnızca gerçek ya da yaklaşık konumu varsa çizilir
  // (göstermelik dükkan halkasına konmaz — seçilemedikleri için yanıltmasın).
  const takenOnMap = taken.flatMap((o) => {
    const c = o.customer.geo ?? approxCoords[o.id];
    return c ? [{ o, lat: c.lat, lng: c.lng }] : [];
  });
  // Haritadaki kuryeler: renk + baş harf + paket sayısı (açıklama kutusu için).
  // Sen en başta, diğerleri ada göre.
  const courierColors = assignCourierColors(
    [...new Set(takenOnMap.map((t) => t.o.courier!))],
    courier,
  );
  const couriersOnMap = [...courierColors.keys()]
    .map((name) => ({
      name,
      color: courierColors.get(name)!,
      initials: courierInitials(name),
      count: takenOnMap.filter((t) => t.o.courier === name).length,
      mine: name === courier,
    }))
    .sort((a, b) => (a.mine === b.mine ? a.name.localeCompare(b.name, "tr") : a.mine ? -1 : 1));
  const courierKey = takenOnMap.map((t) => `${t.o.id}:${t.o.courier}`).join(",");

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // İğneye dokunma: seçimi değiştir + listedeki satıra kaydır ve satırı parlat
  // (harita kapanmasın diye içerik haritanın üstünde değil, satırda okunur).
  const tapPin = (id: string) => {
    toggle(id);
    setFlashId(id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 1800);
    document.getElementById(`pool-row-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const toggleRef = useRef(tapPin);
  toggleRef.current = tapPin;

  useEffect(() => {
    if (open) {
      setSelected(new Set());
      setFlashId(null);
    }
  }, [open]);

  // Pinsizleri açılışta geocode et (haritada yaklaşık göstermek için).
  const toLocate = [...selPinless, ...takenPinless];
  const pinlessKey = toLocate.map((o) => o.id).join(",");
  useEffect(() => {
    if (!open) return;
    if (toLocate.length === 0) {
      setGeocoding(false);
      return;
    }
    let cancelled = false;
    setGeocoding(true);
    (async () => {
      const found = await locateOrders(toLocate, {
        near: shopLocation
          ? { lat: shopLocation.lat, lng: shopLocation.lng }
          : undefined,
        isCancelled: () => cancelled,
      });
      if (cancelled) return;
      setApproxCoords(found);
      setGeocoding(false);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pinlessKey]);

  // Pinsiz tahsilat adresleri — paketlerden ayrı aranır ki onları bekletmesin.
  // Hiç bulunamayan haritada görünmez; kurye onu üstteki listeden açar.
  const tasksToLocate = collectionTasks.flatMap((t) =>
    !t.customer.geo && t.customer.address
      ? [{ id: t.id, customer: { ...t.customer, address: t.customer.address } }]
      : [],
  );
  const tasksToLocateKey = tasksToLocate.map((t) => t.id).join(",");
  useEffect(() => {
    if (!open || tasksToLocate.length === 0) return;
    let cancelled = false;
    void locateOrders(tasksToLocate, {
      near: shopLocation ? { lat: shopLocation.lat, lng: shopLocation.lng } : undefined,
      isCancelled: () => cancelled,
    }).then((found) => {
      if (!cancelled) setTaskApprox(found);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tasksToLocateKey]);

  const tasksOnMap = collectionTasks.flatMap((t) => {
    const c = t.customer.geo ?? taskApprox[t.id];
    return c ? [{ t, lat: c.lat, lng: c.lng }] : [];
  });
  const tasksKey = tasksOnMap.map((x) => `${x.t.id}:${dueOf(x.t)}:${x.lat}:${x.lng}`).join(",");
  const openTaskRef = useRef(onOpenTask);
  openTaskRef.current = onOpenTask;

  // Haritayı kur.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setMapReady(false);
    const el = containerRef.current as
      | (HTMLDivElement & { _leaflet_id?: number })
      | null;
    const initCenter = shopLocation ??
      selPinned[0]?.customer.geo ?? { lat: 41.0082, lng: 28.9784 };

    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !el) return;
      if (el._leaflet_id) delete el._leaflet_id;
      const map = L.map(el, { zoomControl: true, attributionControl: true });
      map.setView([initCenter.lat, initCenter.lng], 13);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(map);
      LRef.current = L;
      mapRef.current = map;
      layerRef.current = L.layerGroup().addTo(map);
      taskLayerRef.current = L.layerGroup().addTo(map);
      setMapReady(true);
      const invalidate = () => {
        try {
          map.invalidateSize(false);
        } catch {
          // ignore
        }
      };
      const ro = new ResizeObserver(() => invalidate());
      ro.observe(el);
      roRef.current = ro;
      setTimeout(invalidate, 120);
      setTimeout(invalidate, 350);
    })();

    return () => {
      cancelled = true;
      if (roRef.current) {
        roRef.current.disconnect();
        roRef.current = null;
      }
      if (mapRef.current) {
        try {
          mapRef.current.remove();
        } catch {
          // ignore
        }
        mapRef.current = null;
      }
      layerRef.current = null;
      taskLayerRef.current = null;
      LRef.current = null;
      setMapReady(false);
      if (el && el._leaflet_id) delete el._leaflet_id;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // İlk açılışta/yeni geocode'da tüm noktalara sığdır (seçimde tekrar zoom yapma).
  const approxKey = Object.keys(approxCoords).sort().join(",");
  const levelOf = (o: Order): PriorityLevel => priorityOf?.(o) ?? "none";
  // Öncelik zamanla değişir → pinler yeniden çizilsin.
  const priorityKey = selectable.map(levelOf).join(",");
  const fitKey = [
    ...onMapStops.map((o) => o.id),
    ...takenOnMap.map((t) => t.o.id),
  ].join(",");
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    if (!open || !mapReady || !L || !map) return;
    const pts: [number, number][] = [];
    if (shopLocation) pts.push([shopLocation.lat, shopLocation.lng]);
    for (const o of onMapStops) {
      const c = coordOf(o)!;
      pts.push([c.lat, c.lng]);
    }
    for (const t of takenOnMap) pts.push([t.lat, t.lng]);
    if (pts.length === 0) return;
    try {
      map.fitBounds(L.latLngBounds(pts).pad(0.2));
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mapReady, fitKey]);

  // İşaretçileri çiz (fit yok → zoom sabit).
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!open || !mapReady || !L || !map || !layer) return;
    layer.clearLayers();

    if (shopLocation) {
      L.marker([shopLocation.lat, shopLocation.lng], {
        icon: L.divIcon({ className: "", html: PIN_SHOP, iconSize: [28, 28] }),
        interactive: false,
      }).addTo(layer);
    }
    for (const t of takenOnMap) {
      const name = t.o.courier!;
      const mine = name === courier;
      const m = L.marker([t.lat, t.lng], {
        icon: L.divIcon({
          className: "",
          html: courierPin(courierColors.get(name) ?? MY_COLOR, courierInitials(name)),
          iconSize: [24, 24],
        }),
      }).addTo(layer);
      // Dokununca: kimde + hangi sipariş + adres (seçim yok, sadece bilgi).
      m.bindPopup(
        `<div style="font-size:12px;line-height:1.4">
          <div style="font-weight:800;color:${courierColors.get(name) ?? MY_COLOR}">${mine ? "Sende" : escapeHtml(name)}</div>
          <div style="font-weight:700">#${escapeHtml(String(t.o.orderNumber))}</div>
          <div style="color:#64748b">${escapeHtml(shortAddr(t.o))}</div>
          <div style="margin-top:4px;border-top:1px solid #e2e8f0;padding-top:4px">${t.o.items
            .map((i) => `<div>${escapeHtml(itemLabel(i))}</div>`)
            .join("")}</div>
        </div>`,
        { closeButton: false, offset: [0, -8] },
      );
    }
    for (const o of onMapStops) {
      const c = coordOf(o)!;
      const sel = selected.has(o.id);
      // Pazaryeri → kanal renginde etiketli; kendi siparişimiz pinli → indigo;
      // geocode'lu yaklaşık → turuncu; konumu yok (göstermelik) → gri ?.
      const located = !!o.customer.geo || !!approxCoords[o.id];
      const pPin = !sel && located ? platformPin(o, !o.customer.geo) : null;
      const html = withPriorityRing(
        sel
          ? PIN_SEL
          : pPin
            ? pPin
            : o.customer.geo
              ? PIN_FREE
              : approxCoords[o.id]
                ? PIN_FREE_APPROX
                : PIN_UNKNOWN,
        levelOf(o),
      );
      const m = L.marker([c.lat, c.lng], {
        icon: L.divIcon({
          className: "",
          html,
          iconSize: sel ? [28, 28] : pPin ? [26, 26] : [22, 22],
        }),
      }).addTo(layer);
      m.on("click", () => toggleRef.current(o.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mapReady, selected, approxKey, fitKey, priorityKey, courierKey]);

  // Tahsilat etiketleri. Haritanın sığdırma alanına katılmazlar: uzaktaki bir
  // borç yüzünden paketler küçülmesin.
  useEffect(() => {
    const L = LRef.current;
    const layer = taskLayerRef.current;
    if (!open || !mapReady || !L || !layer) return;
    layer.clearLayers();
    if (!showTasks) return;
    for (const { t, lat, lng } of tasksOnMap) {
      L.marker([lat, lng], {
        icon: L.divIcon({ className: "", html: taskPin(t, !t.customer.geo), iconSize: [0, 0] }),
        title: t.customer.name,
        zIndexOffset: -1000, // paket iğneleri hep üstte kalır
      })
        .on("click", () => openTaskRef.current(t.id))
        .addTo(layer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mapReady, showTasks, tasksKey]);

  if (!open) return null;

  const allIds = selectable.map((o) => o.id);
  const allSelected = allIds.length > 0 && selected.size === allIds.length;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(allIds));

  // Haritadaki kanallar (açıklama kutusu yalnız görünenleri listeler).
  const channelsOnMap = (["own", "trendyol", "yemeksepeti", "migros"] as const).filter((ch) =>
    onMapStops.some((o) => (ch === "own" ? !isPlatformOrder(o) : o.source === ch)),
  );

  const selectedOrders = selectable.filter((o) => selected.has(o.id));
  const selectedTotal = selectedOrders.reduce((s, o) => s + o.total, 0);

  // Seçilenlerin (pinli + geocode'lu pinsiz) yakınlık sırası toplam mesafesi.
  // Konumu bulunamayanlar (göstermelik dükkan yakını) mesafeyi bozmasın → hariç.
  const selectedMeters = (() => {
    const withGeo: Order[] = selectedOrders
      .map((o) => {
        const c = o.customer.geo ?? approxCoords[o.id];
        return c
          ? ({
              ...o,
              customer: { ...o.customer, geo: { lat: c.lat, lng: c.lng } },
            } as Order)
          : null;
      })
      .filter((o): o is Order => o !== null);
    if (withGeo.length === 0) return 0;
    const ordered = orderStopsByProximity(withGeo, shopLocation);
    let sum = 0;
    let prev: { lat: number; lng: number } | null = shopLocation
      ? { lat: shopLocation.lat, lng: shopLocation.lng }
      : null;
    for (const o of ordered) {
      const g = o.customer.geo!;
      if (prev) sum += haversineMeters(prev, g);
      prev = { lat: g.lat, lng: g.lng };
    }
    return sum;
  })();

  // Verilen paketler için Google rota linki. Pinsizler MÜMKÜNSE geocode'lu
  // (approxCoords) koordinatla eklenir — koordinat + düz metnin karışık gitmesi
  // Google'ın mobil uygulamasında bazen bozulup tek durağa düşmesine yol açıyordu.
  // Yalnızca gerçekten hiç bulunamayanlar (approxCoords'ta da yoksa) metin kalır.
  const routeUrlFor = (
    list: Order[],
    origin?: { lat: number; lng: number } | null,
    approxSource?: Record<string, ApproxHit> | null,
  ) => {
    const coords = approxSource ?? approxCoords;
    const pinned = list.filter((o) => o.customer.geo);
    const pinless = list.filter((o) => !o.customer.geo);
    const approxResolved = pinless
      .filter((o) => coords[o.id])
      .map((o) => coords[o.id]);
    const unresolved = pinless.filter((o) => !coords[o.id]);
    return buildGoogleRouteUrl(
      orderStopsByProximity(pinned, shopLocation),
      approxResolved,
      unresolved.map(fullTextAddress),
      origin,
    );
  };

  // Tıklama içinde senkron aç; origin önceden alınmış son GPS konumu.
  const openRoute = (
    list: Order[],
    approxSource?: Record<string, ApproxHit> | null,
  ) => {
    // GPS yoksa dükkandan başlat — boş başlangıçlı linki Google tek durağa indiriyor.
    openRouteUrl(
      routeUrlFor(list, getRecentDeviceLocation() ?? shopLocation, approxSource),
    );
    warmDeviceLocation();
  };

  const confirmClaim = async () => {
    if (selected.size === 0 || claiming || !onClaim) return;
    setClaiming(true);
    // Üstlenince ekranı ana sayfa kapatır ve "Teslimat"a geçirir.
    try {
      await onClaim([...selected]);
    } finally {
      setClaiming(false);
    }
  };

  const summaryLine =
    selected.size > 0
      ? `${selected.size} paket${selectedMeters > 0 ? ` · ≈ ${formatDistance(selectedMeters)}` : ""} · ${formatCurrency(selectedTotal)}`
      : null;

  // Düz render fonksiyonu (bileşen DEĞİL) — render içinde bileşen tanımlamak her
  // render'da remount'a yol açardı; bu şekilde satırlar key ile korunur.
  const renderRow = (o: Order) => {
    const sel = selected.has(o.id);
    const itemCount = o.items.reduce((s, i) => s + i.quantity, 0);
    const approx = !o.customer.geo;
    const located = !approx || !!approxCoords[o.id];
    return (
      <button
        key={o.id}
        id={`pool-row-${o.id}`}
        onClick={() => toggle(o.id)}
        className={cn(
          "flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left ring-1 transition duration-500 active:scale-[0.99]",
          sel ? "bg-emerald-50 ring-emerald-300" : "bg-white ring-slate-200",
          flashId === o.id && "bg-sky-50 ring-2 ring-sky-400",
        )}
      >
        <span
          className={cn(
            "grid h-6 w-6 shrink-0 place-items-center rounded-lg ring-1 transition",
            sel
              ? "bg-emerald-500 text-white ring-emerald-500"
              : "bg-white ring-slate-300",
          )}
        >
          {sel && <Check className="h-4 w-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-slate-900">
              #{o.orderNumber}
            </span>
            {isPlatformOrder(o) && (
              <span
                className="rounded px-1.5 py-0.5 text-[10px] font-extrabold text-white"
                style={{ background: PLATFORM_HEX[o.source] }}
              >
                {PLATFORM_SHORT[o.source]} · {PLATFORM_NAME[o.source]}
              </span>
            )}
            {levelOf(o) !== "none" && (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold",
                  levelOf(o) === "late"
                    ? "bg-rose-500 text-white"
                    : "bg-amber-100 text-amber-800",
                )}
              >
                <Flame className="h-3 w-3" />
                Öncelikli
              </span>
            )}
            {approx && (
              <span
                className={cn(
                  "rounded px-1.5 py-0.5 text-[10px] font-bold",
                  located
                    ? "bg-amber-100 text-amber-700"
                    : "bg-slate-100 text-slate-500",
                )}
              >
                {!located
                  ? "konum yok"
                  : approxCoords[o.id].fromStreet
                    ? `≈ ${approxCoords[o.id].label}`
                    : "≈ yaklaşık"}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-sm font-medium text-slate-600">
            {shortAddr(o)}
          </p>
          {o.items.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {o.items.slice(0, MAX_ROW_ITEMS).map((i, idx) => {
                const extra = [...(i.options ?? []), i.note].filter(Boolean).join(" · ");
                return (
                  <li key={i.lineId ?? idx} className="text-xs leading-snug text-slate-700">
                    <span className="font-semibold">{itemLabel(i)}</span>
                    {extra && <span className="text-slate-500"> — {extra}</span>}
                  </li>
                );
              })}
              {o.items.length > MAX_ROW_ITEMS && (
                <li className="text-xs font-semibold text-slate-400">
                  +{o.items.length - MAX_ROW_ITEMS} ürün daha
                </li>
              )}
            </ul>
          )}
          <p className="mt-0.5 text-[11px] text-slate-400">
            {o.customer.name} · {itemCount} ürün · {formatCurrency(o.total)}
          </p>
        </div>
      </button>
    );
  };

  const title =
    mode === "route"
      ? "Haritada Planla"
      : selectable.length === 0
        ? "Paket haritası"
        : "Paket seç";
  const subtitle = summaryLine
      ? summaryLine
      : geocoding
        ? "Pinsiz konumlar bulunuyor…"
        : mode === "route"
          ? "Bu sefer götüreceklerini seç"
          : selectable.length === 0
            ? "Boş paket yok — paketlerin konumu"
            : "Rotana uyanlara dokun — kalanlar havuzda kalır";

  return (
    <div className="fixed inset-0 z-1000 flex flex-col bg-slate-100">
      <header className="flex shrink-0 items-center gap-3 bg-slate-900 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold leading-tight">{title}</p>
          <p className="truncate text-xs text-slate-400">{subtitle}</p>
        </div>
        <button
          onClick={onClose}
          aria-label="Kapat"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-slate-300 transition hover:bg-white/10 active:scale-90"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      <div className="relative h-[42vh] shrink-0">
        <div ref={containerRef} className="absolute inset-0 bg-slate-200" />
        {tasksOnMap.length > 0 && (
          <button
            onClick={() => setShowTasks((v) => !v)}
            aria-pressed={showTasks}
            className={cn(
              "absolute top-2.5 right-2.5 z-1000 min-h-11 rounded-xl px-3.5 text-sm font-bold shadow-md ring-1 transition active:scale-95",
              showTasks
                ? "bg-white text-violet-800 ring-violet-300"
                : "bg-violet-700 text-white ring-violet-700",
            )}
          >
            ₺ {showTasks ? "Gizle" : "Göster"} ({tasksOnMap.length})
          </button>
        )}
        {(takenOnMap.length > 0 || channelsOnMap.length > 0) && (
          <div className="pointer-events-none absolute bottom-2 left-2 z-1000 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-white/90 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 shadow-sm">
            {channelsOnMap.map((ch) => (
              <span key={ch} className="flex items-center gap-1">
                <span
                  className="grid h-4 min-w-4 place-items-center rounded-full px-0.5 text-[8px] font-extrabold text-white"
                  style={{ background: ch === "own" ? "#4f46e5" : PLATFORM_HEX[ch] }}
                >
                  {ch === "own" ? "" : PLATFORM_SHORT[ch]}
                </span>
                {ch === "own" ? "Bizim sipariş" : PLATFORM_NAME[ch]}
              </span>
            ))}
            {couriersOnMap.map((c) => (
              <span key={c.name} className="flex items-center gap-1">
                <span
                  className="grid h-4 min-w-4 place-items-center rounded px-0.5 text-[8px] font-extrabold text-white"
                  style={{ background: c.color }}
                >
                  {c.initials}
                </span>
                {c.mine ? "Sen" : c.name} ({c.count})
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {selectable.length > 1 && (
          <button
            onClick={toggleAll}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-sm font-bold text-slate-700 ring-1 ring-slate-200 transition active:scale-[0.99]"
          >
            {allSelected
              ? "Seçimi temizle"
              : `Tümünü seç (${selectable.length})`}
          </button>
        )}
        {selected.size >= CAPACITY_WARN && (
          <p className="flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {selected.size} durak çok olabilir — taşıma kapasitesi ve Google ~10
            durak sınırına dikkat.
          </p>
        )}
        {selPinned.map(renderRow)}
        {selPinless.map(renderRow)}
        {selectable.length === 0 && (
          <p className="px-1 py-6 text-center text-sm font-medium text-slate-500">
            {mode === "route" ? "Paket yok 🎉" : "Havuzda boş paket kalmadı 🎉"}
          </p>
        )}
      </div>

      <div className="shrink-0 border-t border-slate-200 bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {mode === "route" ? (
          selected.size > 0 ? (
            <button
              onClick={() => openRoute(selectedOrders)}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 py-4 text-base font-bold text-white shadow-sm shadow-indigo-600/25 transition active:scale-[0.98]"
            >
              <Navigation className="h-5 w-5 fill-white" />
              Seçilenlere Yol Tarifi ({selected.size} durak)
            </button>
          ) : (
            <button
              disabled
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 py-4 text-base font-bold text-white opacity-50"
            >
              <Navigation className="h-5 w-5 fill-white" />
              Seçilenlere Yol Tarifi
            </button>
          )
        ) : (
          <button
            onClick={() => void confirmClaim()}
            disabled={selected.size === 0 || claiming}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-4 text-base font-bold text-white shadow-sm shadow-emerald-600/25 transition active:scale-[0.98] disabled:opacity-50"
          >
            {claiming ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Check className="h-5 w-5" />
            )}
            Seçilenleri Üstlen{selected.size > 0 ? ` (${selected.size})` : ""}
          </button>
        )}
      </div>
    </div>
  );
}
