import "server-only";

// Migros Yemek bağlantı ayarları — hepsi .env'den (kurulum başına ayrı değerler).
//
//   MIGROS_SECRET_KEY       Entegratör gizli anahtarı (Migros verir, 32 karakter).
//                           POST gövdeleri bununla AES-256-ECB şifrelenir.
//   MIGROS_API_KEY          Restoranın API anahtarı (XApiKey başlığı). Restoran
//                           Migros panelinden üretip bize iletir.
//   MIGROS_BASE_URL         Varsayılan test ortamı; canlıya geçince Migros'un
//                           vereceği adres yazılır.
//   MIGROS_WEBHOOK_USER     Migros'un webhook'larımızı çağırırken kullanacağı
//   MIGROS_WEBHOOK_PASSWORD Basic Auth kullanıcı adı/şifresi (biz belirleriz,
//                           Migros'a webhook adresleriyle birlikte iletiriz).

export const MIGROS_TEST_URL = "https://test.gourmet.migrosonline.com";

export interface MigrosConfig {
  baseUrl: string;
  secretKey: string;
  apiKey: string;
}

// API'ye yazmak için gereken üçlü. Eksikse null → yazma işlemleri "bağlantı
// kurulmadı" hatası döner, webhook ile sipariş almak yine çalışır.
export function migrosConfig(): MigrosConfig | null {
  const secretKey = process.env.MIGROS_SECRET_KEY?.trim();
  const apiKey = process.env.MIGROS_API_KEY?.trim();
  if (!secretKey || !apiKey) return null;
  const baseUrl = (process.env.MIGROS_BASE_URL?.trim() || MIGROS_TEST_URL).replace(/\/+$/, "");
  return { baseUrl, secretKey, apiKey };
}

export function migrosWebhookCreds(): { user: string; password: string } | null {
  const user = process.env.MIGROS_WEBHOOK_USER?.trim();
  const password = process.env.MIGROS_WEBHOOK_PASSWORD?.trim();
  if (!user || !password) return null;
  return { user, password };
}

export function migrosSecretKey(): string | null {
  return process.env.MIGROS_SECRET_KEY?.trim() || null;
}
