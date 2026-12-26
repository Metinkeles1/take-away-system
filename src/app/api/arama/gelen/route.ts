import { NextRequest, NextResponse } from "next/server";
import { deviceFromHeader, isEnabled, parseCall, recordCall } from "@/lib/arama/service";

// Telefon çalınca Android uygulaması buraya yazar.
//   POST  Header: "Authorization: Bearer <eşleştirmede verilen anahtar>"
//   Gövde: { id, phone, agoMs, test? }
//   → { ok, baslik, detay, yol }  (telefondaki bildirimin metni ve açacağı sayfa)
// Aynı id ile tekrar gelen istek ikinci kayıt açmaz (telefon güvenle yeniden dener).
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    if (!(await isEnabled())) return NextResponse.json({ error: "kapali" }, { status: 404 });
    const device = await deviceFromHeader(req.headers.get("authorization"));
    if (!device) return NextResponse.json({ error: "yetkisiz" }, { status: 401 });
    const call = parseCall(await req.json().catch(() => null));
    if (!call) return NextResponse.json({ error: "gecersiz" }, { status: 400 });

    const c = await recordCall(call, device.id);
    const address = [c.address, c.addressDetail].filter(Boolean).join(" ");
    return NextResponse.json({
      ok: true,
      baslik: c.known ? address || c.name || call.phone : "Yeni müşteri",
      detay: c.lastOrder ? `Son sipariş: ${c.lastOrder.summary}` : call.phone,
      yol: `/orders/new?arama=${call.id}`,
    });
  } catch (err) {
    console.error("[POST /api/arama/gelen]", err);
    return NextResponse.json({ error: "sunucu" }, { status: 500 });
  }
}
