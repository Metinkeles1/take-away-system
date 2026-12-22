import { NextResponse } from "next/server";
import { createOrder } from "@/actions/orders";
import type { Order } from "@/types";

// Yeni sipariş kaydı. İstemci bağlantı koparsa AYNI sipariş id'siyle tekrar
// dener; createOrder aynı id'yi ikinci kez oluşturmaz (bkz. orderStore).
export async function POST(req: Request) {
  try {
    const { order, updateSavedAddress, replaceExisting } = (await req.json()) as {
      order?: Order;
      updateSavedAddress?: boolean;
      replaceExisting?: boolean;
    };
    if (!order?.id || !order.items?.length || !order.customer?.phone || !order.payment?.method) {
      return NextResponse.json({ ok: false, error: "Sipariş bilgisi eksik" }, { status: 400 });
    }
    const res = await createOrder(order, { updateSavedAddress, replaceExisting });
    return NextResponse.json(res, { status: res.ok ? 200 : 500 });
  } catch (err) {
    console.error("[POST /api/orders/create]", err);
    return NextResponse.json({ ok: false, error: "Sipariş kaydedilemedi" }, { status: 500 });
  }
}
