import { NextResponse } from "next/server";
import { isBridge } from "@/lib/ads/auth";
import { finishSync, startSync, type FinishBody } from "@/lib/ads/sync";

// Köprü script'inin (extensions/google-ads/kopru.js) saatte bir konuştuğu uç.
//   { accountId, phase: "start" }        → { days, commands }
//   { accountId, phase: "finish", ... }  → { saved, ignored }
export const dynamic = "force-dynamic";

const MAX_ROWS = 20_000;

export async function POST(req: Request) {
  if (!isBridge(req)) return NextResponse.json({ error: "yetkisiz" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as
    | (FinishBody & { accountId?: string; phase?: string })
    | null;
  const accountId = String(body?.accountId ?? "").trim();
  if (!body || !accountId) return NextResponse.json({ error: "geçersiz gövde" }, { status: 400 });
  if ((body.rows?.length ?? 0) > MAX_ROWS || (body.actions?.length ?? 0) > MAX_ROWS) {
    return NextResponse.json({ error: "çok fazla satır" }, { status: 413 });
  }

  try {
    if (body.phase === "start") return NextResponse.json(await startSync(accountId));
    if (body.phase === "finish") return NextResponse.json(await finishSync(accountId, body));
    return NextResponse.json({ error: "bilinmeyen adım" }, { status: 400 });
  } catch (err) {
    console.error("[POST /api/ads/sync]", err);
    return NextResponse.json({ error: "kaydedilemedi" }, { status: 500 });
  }
}
