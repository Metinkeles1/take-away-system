import "server-only";

import { timingSafeEqual } from "node:crypto";

// POS bağlantısının aç/kapa düğmesi: POS_YAZICI_TOKEN yoksa (veya 16 karakterden
// kısaysa) /api/pos/* uçları hiç yokmuş gibi 404 döner. Bağı koparmak için
// Vercel'den bu değişkeni silmek yeterli; kod kalabilir.
const token = () => process.env.POS_YAZICI_TOKEN ?? "";

export function posEnabled(): boolean {
  return token().length >= 16;
}

export function posAuthorized(header: string | null): boolean {
  const t = token();
  const given = header?.replace(/^Bearer\s+/i, "") ?? "";
  if (t.length < 16 || given.length !== t.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(t));
}
