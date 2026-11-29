import "server-only";

// Migros Yemek API istemcisi (yazma yönü: kabul / red / hazırlandı / yola çıktı
// / teslim / iptal). Siparişler bize webhook ile gelir (bkz. app/api/migros/webhook).
//
// Kurallar (Migros dokümanı):
//  - Her istekte "XApiKey: <restoran api key>" başlığı.
//  - POST gövdeleri { "value": "<AES ile şifrelenmiş JSON>" } olarak gider.
//  - GET isteklerinde şifreleme yok.
//  - Yanıt: { success, errorMessage, validatonErrorMessages, data? }

import { migrosConfig } from "./config";
import { migrosEncrypt } from "./crypto";

const TIMEOUT_MS = 10_000;

export type MigrosResult<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

interface MigrosEnvelope<T> {
  success?: boolean;
  // Swagger: { errorCode, errorTitle, errorDetail, isSystemError } (eski sürümlerde düz metin olabilir)
  errorMessage?: unknown;
  // Swagger: [{ field, cause, errorDetail }] — alan adı Migros'ta bu yazımla
  validatonErrorMessages?: unknown;
  data?: T;
}

function errText(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (!v || typeof v !== "object") return "";
  const o = v as Record<string, unknown>;
  const parts = [o.errorTitle, o.errorDetail ?? o.cause].filter((x): x is string => typeof x === "string" && !!x.trim());
  const field = typeof o.field === "string" && o.field ? `${o.field}: ` : "";
  return parts.length ? field + parts.join(" — ") : typeof o.errorCode === "string" ? o.errorCode : "";
}

function envelopeError(json: MigrosEnvelope<unknown> | null, status: number): string {
  const v = json?.validatonErrorMessages;
  const extra = Array.isArray(v) ? v.map(errText).filter(Boolean).join(", ") : "";
  return errText(json?.errorMessage) || extra || `Migros yanıtı: HTTP ${status}`;
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<MigrosResult<T>> {
  const cfg = migrosConfig();
  if (!cfg) return { ok: false, error: "Migros bağlantısı kurulmadı (MIGROS_SECRET_KEY / MIGROS_API_KEY)" };
  try {
    const res = await fetch(`${cfg.baseUrl}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        XApiKey: cfg.apiKey,
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      body: method === "POST" ? JSON.stringify({ value: migrosEncrypt(JSON.stringify(body ?? {}), cfg.secretKey) }) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => null)) as MigrosEnvelope<T> | null;
    if (!res.ok || json?.success === false) return { ok: false, error: envelopeError(json, res.status) };
    return { ok: true, data: json?.data };
  } catch (err) {
    const msg = err instanceof Error && err.name === "TimeoutError" ? "Migros yanıt vermedi" : "Migros'a ulaşılamadı";
    console.warn(`[migros ${path}]`, err);
    return { ok: false, error: msg };
  }
}

// Migros'un sipariş adımları — Order/v2/UpdateOrderStatus "orderStatus" değerleri.
// Sıra zorunlu: Approved → Prepared → Delivery → Completed.
export type MigrosStep = "Approved" | "Rejected" | "Prepared" | "Delivery" | "Completed";

export function updateMigrosOrderStatus(args: {
  orderId: number;
  storeId: number;
  status: MigrosStep;
  cancelReasonId?: number;
}): Promise<MigrosResult> {
  return call("POST", "/Order/v2/UpdateOrderStatus", {
    orderId: args.orderId,
    storeId: args.storeId,
    orderStatus: args.status,
    ...(args.cancelReasonId != null ? { cancelReasonId: args.cancelReasonId } : {}),
  });
}

// Onaylanmış siparişi iptal (henüz onaylanmamışı "Rejected" ile reddet).
export function cancelMigrosOrder(args: {
  orderId: number;
  storeId: number;
  userId: number;
  cancelReasonId: number;
}): Promise<MigrosResult> {
  return call("POST", "/Order/v2/CancelOrder", { ...args, notifyUser: true });
}

export interface MigrosCancelReason {
  reasonId: number;
  reason: string;
}

export async function getMigrosCancelReasons(): Promise<MigrosResult<MigrosCancelReason[]>> {
  const res = await call<unknown[]>("GET", "/Mapping/v2/GetCancelReasons");
  if (!res.ok) return res;
  // Alan adları dokümanda kesin değil (reasonId + açıklama) → esnek oku.
  const list = (Array.isArray(res.data) ? res.data : [])
    .map((r) => {
      const o = (r ?? {}) as Record<string, unknown>;
      const reasonId = Number(o.reasonId ?? o.id);
      const reason = String(o.description ?? o.reason ?? o.name ?? o.text ?? "").trim();
      return { reasonId, reason: reason || `Sebep ${reasonId}` };
    })
    .filter((r) => Number.isFinite(r.reasonId));
  return { ok: true, data: list };
}

// Bağlantı testi: API anahtarıyla restoran bilgisini okur.
export function getMigrosStoreDetail(): Promise<MigrosResult<Record<string, unknown>>> {
  return call("GET", "/Store/GetStoreDetail");
}
