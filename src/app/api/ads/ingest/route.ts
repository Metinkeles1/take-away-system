import { NextRequest, NextResponse } from "next/server";
import { isBridge } from "@/lib/ads/auth";
import { ingestAdHourly, type AdHourlyRow } from "@/lib/ads/ingest";
import { markSeen } from "@/lib/ads/sync";

// ESKİ köprünün (v1, 02-kopru.js) uç noktası. Yeni köprü /api/ads/sync kullanır;
// Google Ads'teki script yenilenince bu dosya silinebilir.
// Erişim: ADS_INGEST_TOKEN — script'teki AYAR.ANAHTAR ile aynı olmalı.
//   POST /api/ads/ingest   Header: "Authorization: Bearer <token>"
//   Gövde: { accountId: string, rows: AdHourlyRow[] }
// Sadece kayıt yapar; reklam hesabında hiçbir şeyi değiştirmez.
export const dynamic = "force-dynamic";

const MAX_ROWS = 5000;

export async function POST(req: NextRequest) {
  if (!isBridge(req)) return NextResponse.json({ error: "yetkisiz" }, { status: 401 });

  let accountId: string;
  let rows: Partial<AdHourlyRow>[];
  try {
    const json = await req.json();
    accountId = String(json?.accountId ?? "").trim();
    rows = Array.isArray(json?.rows) ? json.rows : [];
  } catch {
    return NextResponse.json({ error: "geçersiz gövde" }, { status: 400 });
  }
  if (!accountId) return NextResponse.json({ error: "accountId yok" }, { status: 400 });
  if (rows.length > MAX_ROWS) return NextResponse.json({ error: "çok fazla satır" }, { status: 413 });

  try {
    await markSeen(accountId);
    return NextResponse.json(await ingestAdHourly(accountId, rows));
  } catch (err) {
    console.error("[POST /api/ads/ingest]", err);
    return NextResponse.json({ error: "kaydedilemedi" }, { status: 500 });
  }
}
