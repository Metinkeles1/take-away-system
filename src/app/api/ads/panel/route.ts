import { NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { cancelCommand, createCommand } from "@/lib/ads/commands";
import { currentAccountId, getAdOverview, saveAdSettings } from "@/lib/ads/overview";
import { ALL_DAYS, type AdPanelRequest } from "@/lib/ads/types";

// Reklam ekranının (/reklam) okuma ve yazma ucu.
export const dynamic = "force-dynamic";

const PERIODS = [7, 30, 90, ALL_DAYS];
const ACTIONS = ["pause", "enable", "budget"];

export async function GET(req: Request) {
  const days = Number(new URL(req.url).searchParams.get("days"));
  try {
    return NextResponse.json(await getAdOverview(PERIODS.includes(days) ? days : ALL_DAYS), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[GET /api/ads/panel]", err);
    return NextResponse.json({ error: "Reklam verisi alınamadı" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const bad = (error: string) => NextResponse.json({ ok: false, error }, { status: 400 });
  // Başka bir siteden gizlice gönderilen formlar JSON başlığı taşıyamaz.
  if (!req.headers.get("content-type")?.startsWith("application/json")) return bad("Geçersiz istek");
  const body = (await req.json().catch(() => null)) as AdPanelRequest | null;
  if (!body) return bad("Geçersiz istek");

  try {
    await connectDB();
    if (body.type === "settings" && body.settings) {
      return NextResponse.json(await saveAdSettings(body.settings));
    }
    const accountId = await currentAccountId();
    if (!accountId) return bad("Önce köprüyü kurun");
    if (body.type === "cancel") return NextResponse.json(await cancelCommand(accountId, String(body.id)));
    if (body.type === "command" && ACTIONS.includes(body.action)) {
      return NextResponse.json(
        await createCommand(accountId, {
          campaignId: String(body.campaignId),
          action: body.action,
          amount: body.amount,
        }),
      );
    }
    return bad("Geçersiz istek");
  } catch (err) {
    console.error("[POST /api/ads/panel]", err);
    return NextResponse.json({ ok: false, error: "Kaydedilemedi" }, { status: 500 });
  }
}
