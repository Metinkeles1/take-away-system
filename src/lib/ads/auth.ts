import { createHash, timingSafeEqual } from "node:crypto";

// Köprü script'inin kimliği: "Authorization: Bearer <ADS_INGEST_TOKEN>".
export function isBridge(req: Request): boolean {
  const token = process.env.ADS_INGEST_TOKEN;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!token || !given) return false;
  const hash = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(token), hash(given));
}
