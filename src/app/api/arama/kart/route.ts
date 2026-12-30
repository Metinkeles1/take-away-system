import { NextRequest, NextResponse } from "next/server";
import { activeCalls, getCall, handleCall } from "@/lib/arama/service";

// Arama kartlarının ucu. Server action değil: action'lar sayfa geçişiyle aynı
// kuyrukta bekler, "Sipariş al" deyince yeni sipariş ekranı bu isteğin
// bitmesini bekliyordu.
//   GET  ?sira=<id,id>  → { enabled, calls }  (sıradakiler süresi geçse de döner)
//   GET  ?id=<id>       → { call }
//   POST { id }         → kartı bütün ekranlardan kaldırır
export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

export async function GET(req: NextRequest) {
  try {
    const params = req.nextUrl.searchParams;
    const id = params.get("id");
    if (id) return NextResponse.json({ call: await getCall(id) }, NO_STORE);
    const queued = (params.get("sira") ?? "").split(",").filter(Boolean).slice(0, 20);
    return NextResponse.json(await activeCalls(queued), NO_STORE);
  } catch (err) {
    console.error("[GET /api/arama/kart]", err);
    return NextResponse.json({ error: "sunucu" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
    if (typeof body?.id !== "string" || !body.id) {
      return NextResponse.json({ ok: false, error: "gecersiz" }, { status: 400 });
    }
    await handleCall(body.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[POST /api/arama/kart]", err);
    return NextResponse.json({ ok: false, error: "sunucu" }, { status: 500 });
  }
}
