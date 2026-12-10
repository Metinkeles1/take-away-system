"use server";

import { getMenuCategories } from "@/actions/menuCategories";
import { listPrintAgentDevices, queuePanelReceipt } from "@/lib/printAgent/agent";
import { getOrderById } from "@/actions/orders";
import { getProducts } from "@/actions/products";
import { getOpenAccountsByPhone, openAccountsExcluding } from "@/lib/orders/openAccounts";
import { AGENT_ONLINE_MS } from "@/lib/printAgent/constants";
import {
  lastOrderStation,
  queueOrderStations,
  queueStationTest,
  readStationConfig,
  stationsActive,
  writeStationConfig,
} from "@/lib/printAgent/stations";
import { MAX_STATIONS, type PrintStation, type PrintStationConfig } from "@/lib/printAgent/stationTypes";
import type { DebtPrintMode, MenuCategory } from "@/types";

export type StationDeviceRow = {
  deviceId: string;
  host: string;
  online: boolean;
  printers: string[];
};

export type StationSettings = {
  config: PrintStationConfig;
  devices: StationDeviceRow[];
  categories: MenuCategory[];
  products: { id: string; name: string; category: string }[];
};

type Result = { ok: boolean; error?: string };

export async function getStationSettings(): Promise<StationSettings> {
  const [config, devices, categories, products] = await Promise.all([
    readStationConfig(),
    listPrintAgentDevices(),
    getMenuCategories().catch(() => []),
    getProducts().catch(() => []),
  ]);
  const now = Date.now();
  return {
    config,
    categories,
    products: products.map((p) => ({ id: p.id, name: p.name, category: p.category })),
    devices: devices
      .filter((d) => !d.uninstallRequestedAt)
      .map((d) => ({
        deviceId: d.deviceId,
        host: d.host || "Bilgisayar",
        online: !!d.lastSeenAt && now - d.lastSeenAt.getTime() < AGENT_ONLINE_MS,
        printers: d.printers,
      })),
  };
}

const cleanId = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24);

export async function saveStationSettings(input: PrintStationConfig): Promise<Result> {
  try {
    if (!Array.isArray(input.stations) || input.stations.length > MAX_STATIONS) {
      return { ok: false, error: `En fazla ${MAX_STATIONS} istasyon` };
    }
    const knownDevices = new Set((await listPrintAgentDevices()).map((d) => d.deviceId));
    const seenIds = new Set<string>();
    const seenCats = new Set<string>();
    const seenProducts = new Set<string>();
    const stations: PrintStation[] = [];
    for (const s of input.stations) {
      const name = String(s.name ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
      if (!name) return { ok: false, error: "İstasyon adı boş olamaz" };
      const id = cleanId(String(s.id ?? "")) || `st${stations.length + 1}`;
      if (seenIds.has(id)) return { ok: false, error: "İstasyon kimliği tekrar ediyor" };
      seenIds.add(id);
      // Bir kategori yalnız bir istasyona gider (ilk seçen kalır).
      const categories = (Array.isArray(s.categories) ? s.categories : [])
        .map(String)
        .filter((c) => c && !seenCats.has(c));
      categories.forEach((c) => seenCats.add(c));
      // Tek tek ürünler de yalnız bir istasyonda.
      const products = (Array.isArray(s.products) ? s.products : [])
        .map(String)
        .filter((p) => p && !seenProducts.has(p))
        .slice(0, 200);
      products.forEach((p) => seenProducts.add(p));
      stations.push({
        id,
        name,
        categories,
        products,
        deviceId: knownDevices.has(s.deviceId) ? s.deviceId : "",
        printerName: String(s.printerName ?? "").slice(0, 120),
      });
    }

    const prev = await readStationConfig();
    const enabled = !!input.enabled;
    await writeStationConfig({
      enabled,
      // Yeni açıldıysa önceden gelmiş platform siparişleri istasyona basılmasın.
      enabledAt: enabled && !prev.enabled ? new Date().toISOString() : prev.enabledAt,
      fallbackStationId: seenIds.has(input.fallbackStationId) ? input.fallbackStationId : "",
      stations,
    });
    return { ok: true };
  } catch (err) {
    console.error("[saveStationSettings]", err);
    return { ok: false, error: "Ayar kaydedilemedi" };
  }
}

// Kayıtlı ayardaki istasyona deneme fişi (birkaç sn).
export async function testStation(stationId: string): Promise<Result> {
  try {
    const cfg = await readStationConfig();
    const s = cfg.stations.find((x) => x.id === stationId);
    if (!s) return { ok: false, error: "Önce kaydedin" };
    if (!s.deviceId) return { ok: false, error: "Bu istasyona bilgisayar seçilmedi" };
    await queueStationTest(s);
    return { ok: true };
  } catch (err) {
    console.error("[testStation]", err);
    return { ok: false, error: "Deneme fişi gönderilemedi" };
  }
}

// Panel "Tamamla + Yazdır": kasa fişi tarayıcıdan, istasyon fişleri programdan.
// Ayar kapalıysa hiçbir şey yapmaz.
export async function sendOrderToStations(orderId: string): Promise<Result & { queued?: number }> {
  try {
    const queued = await queueOrderStations(orderId);
    return { ok: true, queued };
  } catch (err) {
    console.error("[sendOrderToStations]", err);
    return { ok: false, error: "Mutfak fişleri gönderilemedi" };
  }
}

// Sipariş detayı: istasyonlar açık mı (düğme ve istasyon adları için).
export async function getActiveStationNames(): Promise<string[]> {
  try {
    const cfg = await readStationConfig();
    if (!stationsActive(cfg)) return [];
    return cfg.stations.filter((s) => s.deviceId).map((s) => s.name);
  } catch {
    return [];
  }
}

// Sipariş detayı "Mutfağa Gönder": istasyon fişlerini (yeniden) basar.
// force=false iken fiş daha önce gönderildiyse basmaz, already döner → düğme sorar.
export async function resendOrderToStations(
  orderId: string,
  force = false,
): Promise<Result & { queued?: number; already?: { at: string; printed: boolean } }> {
  try {
    if (!force) {
      const last = await lastOrderStation(orderId);
      if (last) return { ok: false, already: { at: last.at.toISOString(), printed: last.printed } };
    }
    const queued = await queueOrderStations(orderId, true);
    if (queued === 0) {
      return { ok: false, error: "Bu siparişte istasyona giden ürün yok ya da istasyonlar kapalı" };
    }
    return { ok: true, queued };
  } catch (err) {
    console.error("[resendOrderToStations]", err);
    return { ok: false, error: "Mutfak fişleri gönderilemedi" };
  }
}

// Telefondan "Kasa yazıcısından bas": kasa fişi kasadaki programdan çıkar.
// Fişte müşterinin diğer açık hesapları da yer alır (tarayıcı fişiyle aynı).
export async function printOrderAtKasa(
  orderId: string,
  debtMode: DebtPrintMode = "detail",
): Promise<Result> {
  try {
    const order = await getOrderById(orderId);
    if (!order) return { ok: false, error: "Sipariş bulunamadı" };
    const phone = order.customer.phone?.trim() ?? "";
    const open = phone.length >= 6 ? (await getOpenAccountsByPhone([phone])).get(phone) : undefined;
    return await queuePanelReceipt(order, openAccountsExcluding(open, order.id) ?? null, debtMode);
  } catch (err) {
    console.error("[printOrderAtKasa]", err);
    return { ok: false, error: "Fiş kasaya gönderilemedi" };
  }
}
