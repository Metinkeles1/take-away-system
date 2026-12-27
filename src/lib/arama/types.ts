// Arama Yakalayıcı — sunucu ve ekranın ortak veri şekilleri (bağımlılığı yok).

export const ARAMA_CHANNEL = "arama";
export const ARAMA_EVENT = "changed";

/** Ayarlar'da aç/kapa yapılınca aynı sekmedeki kartlara haber veren pencere olayı. */
export const SETTINGS_EVENT = "arama:ayar";

/** Kart, arama geldikten sonra bu süre boyunca ekranda kalabilir. */
export const CARD_WINDOW_MS = 10 * 60_000;

/** Sipariş formuna yazılacak müşteri. address boşsa kayıtlı müşteri değildir. */
export interface CallFill {
  phone: string;
  address: string;
  addressDetail?: string;
  addressId?: string;
}

export interface CallerInfo {
  known: boolean;
  /** Gerçek isim varsa; panelde isim çoğu zaman numaradır, o durumda boş. */
  name: string;
  address: string;
  addressDetail: string;
  addressId?: string;
  orderCount: number;
  lastOrder: { at: string; summary: string; total: number } | null;
  openAccountTotal: number;
}

export interface IncomingCall {
  id: string;
  phone: string;
  at: string;
  test: boolean;
  caller: CallerInfo;
}

export interface ActiveCalls {
  enabled: boolean;
  calls: IncomingCall[];
}

/** Panelden indirilebilen Android uygulaması. */
export interface AramaApp {
  size: number;
  uploadedAt: string;
}

export interface AramaSettings {
  enabled: boolean;
  app: AramaApp | null;
  devices: { id: string; name: string; lastSeenAt: string | null }[];
  recent: { id: string; phone: string; at: string; test: boolean }[];
}
