import { NextRequest, NextResponse } from "next/server";
import { posAuthorized, posEnabled } from "@/lib/pos/auth";
import { parsePosTicketRequest } from "@/lib/pos/contract";
import { queuePosTickets } from "@/lib/pos/bridge";

// Salon POS'unun istasyon fişleri (sipariş / ek sipariş / iptal / değişiklik).
// Fiş, paket siparişleriyle aynı kuyruğa girer; kasa programı seçili yazıcıdan basar.
//   POST /api/pos/fis   Header: "Authorization: Bearer <POS_YAZICI_TOKEN>"
//   Gövde: PosTicketRequest (bkz. lib/pos/contract.ts)
//   → { ok, basilan: [{ istasyonId, ad, adet }], atlanan: [istasyonId] }
// Aynı `anahtar` ile tekrar gelen istek yeni fiş açmaz (POS güvenle yeniden dener).
// Bağlantı hakkında: lib/pos/README.md
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!posEnabled()) return NextResponse.json({ error: "bulunamadı" }, { status: 404 });
  if (!posAuthorized(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "yetkisiz" }, { status: 401 });
  }
  const body = parsePosTicketRequest(await req.json().catch(() => null));
  if (!body) return NextResponse.json({ error: "geçersiz gövde" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await queuePosTickets(body)) });
  } catch (err) {
    console.error("[POST /api/pos/fis]", err);
    return NextResponse.json({ error: "kuyruğa alınamadı" }, { status: 500 });
  }
}
