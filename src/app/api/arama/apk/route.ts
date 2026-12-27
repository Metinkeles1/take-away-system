import { NextResponse } from "next/server";
import { readApk } from "@/lib/arama/apk";
import { isEnabled } from "@/lib/arama/service";

// Ayarlar → Arama Yakalayıcı → "Uygulamayı indir".
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const file = (await isEnabled()) ? await readApk() : null;
    if (!file) return NextResponse.json({ error: "uygulama-yok" }, { status: 404 });
    return new NextResponse(new Uint8Array(file), {
      headers: {
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Disposition": 'attachment; filename="arama-yakalayici.apk"',
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[GET /api/arama/apk]", err);
    return NextResponse.json({ error: "sunucu" }, { status: 500 });
  }
}
