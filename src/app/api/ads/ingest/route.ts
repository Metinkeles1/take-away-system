import { NextRequest, NextResponse } from "next/server";
import { ingestAdHourly, type AdHourlyRow } from "@/lib/ads/ingest";

// Google Ads köprü script'inin (Masaüstü/Google Ads/02-kopru.js) saatlik rakam gönderdiği uç.
// Erişim: ADS_INGEST_TOKEN — script'teki AYAR.ANAHTAR ile aynı olmalı.
//   POST /api/ads/ingest   Header: "Authorization: Bearer <token>"
//   Gövde: { accountId: string, rows: AdHourlyRow[] }
// Sadece kayıt yapar; reklam hesabında hiçbir şeyi değiştirmez.
export const dynamic = "force-dynamic";

const MAX_ROWS = 5000;

export async function POST(req: NextRequest) {
  const token = process.env.ADS_INGEST_TOKEN;
  const provided = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!token || provided !== token) {
    return NextResponse.json({ error: "yetkisiz" }, { status: 401 });
  }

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
    return NextResponse.json(await ingestAdHourly(accountId, rows));
  } catch (err) {
    console.error("[POST /api/ads/ingest]", err);
    return NextResponse.json({ error: "kaydedilemedi" }, { status: 500 });
  }
}
