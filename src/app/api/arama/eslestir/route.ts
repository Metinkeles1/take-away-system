import { NextRequest, NextResponse } from "next/server";
import { isEnabled, pairDevice } from "@/lib/arama/service";

// Telefonu panele bağlar: Ayarlar'daki 6 haneli kodu kalıcı anahtara çevirir.
//   POST { kod, cihaz } → { ok, token }
// Hakkında: src/lib/arama/README.md
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    if (!(await isEnabled())) return NextResponse.json({ error: "kapali" }, { status: 404 });
    const body = (await req.json().catch(() => null)) as { kod?: unknown; cihaz?: unknown } | null;
    const code = typeof body?.kod === "string" ? body.kod.replace(/\D/g, "") : "";
    const token =
      code.length === 6
        ? await pairDevice(code, typeof body?.cihaz === "string" ? body.cihaz : "")
        : null;
    if (!token) return NextResponse.json({ error: "kod-gecersiz" }, { status: 403 });
    return NextResponse.json({ ok: true, token });
  } catch (err) {
    console.error("[POST /api/arama/eslestir]", err);
    return NextResponse.json({ error: "sunucu" }, { status: 500 });
  }
}
