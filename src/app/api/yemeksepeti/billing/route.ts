import { NextRequest, NextResponse } from "next/server";
import { claimBillingJobs, recordBillingReport } from "@/lib/yemeksepeti/billing";

// Hakediş otomatik çekme — kasadaki eklenti ile konuşan uç (v0.8).
//   GET  → detayı çekilecek sipariş numaraları (hesabı eksik olanlar)
//   POST → eklentinin son çekme raporu (Ayarlar'da gösterilir)
// Erişim: ingest ile aynı anahtar (YEMEKSEPETI_INGEST_TOKEN).
export const dynamic = "force-dynamic";

function authorized(req: NextRequest): boolean {
  const token = process.env.YEMEKSEPETI_INGEST_TOKEN;
  const provided = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  return !!token && provided === token;
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "yetkisiz" }, { status: 401 });
  try {
    const jobs = await claimBillingJobs();
    // orderIds: v0.8.0 eklentiler için; jobs (tarihli): v0.8.1+.
    return NextResponse.json({ orderIds: jobs.map((j) => j.orderId), jobs });
  } catch (err) {
    console.error("[GET /api/yemeksepeti/billing]", err);
    return NextResponse.json({ orderIds: [], jobs: [] }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "yetkisiz" }, { status: 401 });
  try {
    const body = (await req.json()) as Record<string, unknown>;
    await recordBillingReport(body);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[POST /api/yemeksepeti/billing]", err);
    return NextResponse.json({ error: "kaydedilemedi" }, { status: 500 });
  }
}
