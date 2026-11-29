import { timingSafeEqual } from "crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { migrosSecretKey, migrosWebhookCreds } from "@/lib/migros/config";
import { migrosDecrypt } from "@/lib/migros/crypto";
import { notifyOrdersChanged } from "@/lib/pusher/server";
import {
  advanceMigrosOrder,
  ingestMigrosDeliveryStatus,
  ingestMigrosOrderCancelled,
  ingestMigrosOrderCreated,
  isMigrosAutoAccept,
} from "@/lib/migros/orders";

// Migros Yemek webhook'ları (Migros'a iletilecek adresler):
//   POST /api/migros/webhook/order-created     Sipariş oluştu
//   POST /api/migros/webhook/order-cancelled   Sipariş iptal edildi / reddedildi
//   POST /api/migros/webhook/delivery-status   Migros kuryesinin durumu değişti
// Yetki: Basic Auth (MIGROS_WEBHOOK_USER / MIGROS_WEBHOOK_PASSWORD).
// Migros hata alırsa 10-20-30 sn arayla 3 kez dener → hızlı 200 dönmek önemli.
export const dynamic = "force-dynamic";

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function authorized(req: NextRequest): boolean {
  const creds = migrosWebhookCreds();
  if (!creds) return false;
  const h = req.headers.get("authorization") ?? "";
  if (!/^Basic\s+/i.test(h)) return false;
  const decoded = Buffer.from(h.replace(/^Basic\s+/i, ""), "base64").toString("utf8");
  const i = decoded.indexOf(":");
  if (i < 0) return false;
  return same(decoded.slice(0, i), creds.user) && same(decoded.slice(i + 1), creds.password);
}

// Gövde düz JSON gelir; Migros şifreli ({ value }) gönderirse de çöz.
function unwrap(json: unknown): unknown {
  const v = (json as { value?: unknown } | null)?.value;
  const key = migrosSecretKey();
  if (typeof v === "string" && key && Object.keys(json as object).length === 1) {
    try {
      return JSON.parse(migrosDecrypt(v, key));
    } catch {
      // şifreli değilmiş — olduğu gibi kullan
    }
  }
  return json;
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ event: string }> }) {
  if (!authorized(req)) return NextResponse.json({ success: false, errorMessage: "unauthorized" }, { status: 401 });
  const { event } = await params;

  let body: unknown;
  try {
    body = unwrap(await req.json());
  } catch {
    return NextResponse.json({ success: false, errorMessage: "invalid body" }, { status: 400 });
  }

  try {
    if (event === "order-created") {
      const { orderId, isNew } = await ingestMigrosOrderCreated(body);
      if (isNew) {
        after(async () => {
          if (!(await isMigrosAutoAccept())) return;
          const res = await advanceMigrosOrder(orderId, "Approved", "auto");
          if (!res.ok) console.warn("[migros auto-accept]", orderId, res.error);
          await notifyOrdersChanged("migros-accepted").catch(() => {});
        });
      }
    } else if (event === "order-cancelled") {
      await ingestMigrosOrderCancelled(body);
    } else if (event === "delivery-status") {
      await ingestMigrosDeliveryStatus(body);
    } else {
      return NextResponse.json({ success: false, errorMessage: "unknown event" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error(`[POST /api/migros/webhook/${event}]`, err);
    return NextResponse.json({ success: false, errorMessage: "could not save" }, { status: 500 });
  }
}
