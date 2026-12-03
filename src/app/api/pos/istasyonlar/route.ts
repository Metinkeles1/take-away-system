import { NextRequest, NextResponse } from "next/server";
import { posAuthorized, posEnabled } from "@/lib/pos/auth";
import { listPosStations } from "@/lib/pos/bridge";

// Salon POS'u (konak-kebap-pos) hangi ürünlerin fiş bastığını buradan öğrenir:
// "Gönder" butonu, sayacı ve "göndermeden çıkma" uyarısı bu listeye göre çalışır.
//   GET /api/pos/istasyonlar   Header: "Authorization: Bearer <POS_YAZICI_TOKEN>"
//   → { istasyonlar: [{ id, ad, kategoriler, urunler }] }  (yalnız basabilenler)
// Bağlantı hakkında: lib/pos/README.md
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!posEnabled()) return NextResponse.json({ error: "bulunamadı" }, { status: 404 });
  if (!posAuthorized(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "yetkisiz" }, { status: 401 });
  }
  try {
    return NextResponse.json({ istasyonlar: await listPosStations() });
  } catch (err) {
    console.error("[GET /api/pos/istasyonlar]", err);
    return NextResponse.json({ error: "okunamadı" }, { status: 500 });
  }
}
