import { NextResponse } from "next/server";
import { updateOrderDetails } from "@/actions/orderEdit";

// Sipariş düzenlemeyi kaydeder. Aynı içerik ikinci kez gelirse sonuç değişmez;
// istemci bağlantı koparsa güvenle tekrar dener.
export async function POST(req: Request) {
  try {
    const { id, ...input } = (await req.json()) as { id?: string } & Parameters<
      typeof updateOrderDetails
    >[1];
    if (!id || !Array.isArray(input.items) || !input.customer) {
      return NextResponse.json({ ok: false, error: "Sipariş bilgisi eksik" }, { status: 400 });
    }
    const { retry, ...res } = await updateOrderDetails(id, input);
    return NextResponse.json(res, { status: res.ok ? 200 : retry ? 500 : 400 });
  } catch (err) {
    console.error("[POST /api/orders/edit]", err);
    return NextResponse.json({ ok: false, error: "Sipariş güncellenemedi" }, { status: 500 });
  }
}
