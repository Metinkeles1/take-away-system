import { NextResponse } from "next/server";
import { setOrderPaymentMethod, setOrderPaymentSplit } from "@/actions/orders";
import { isDoorMethod } from "@/lib/orders/paymentSplit";
import type { MealCardBrand, PaymentMethod, PaymentPart } from "@/types";

// Kuryenin kapıda seçtiği ödeme: ya tek yöntem ({ method }) ya da bölünmüş
// ödeme ({ split }; null bölmeyi kaldırır).
export async function POST(req: Request) {
  try {
    const { id, method, mealCardBrand, split } = (await req.json()) as {
      id?: string;
      method?: PaymentMethod;
      mealCardBrand?: MealCardBrand;
      split?: PaymentPart[] | null;
    };
    if (!id || (split === undefined && !isDoorMethod(method))) {
      return NextResponse.json({ ok: false, error: "Ödeme bilgisi eksik" }, { status: 400 });
    }
    const res =
      split !== undefined
        ? await setOrderPaymentSplit(id, split)
        : await setOrderPaymentMethod(id, method as PaymentMethod, mealCardBrand);
    return NextResponse.json(res, { status: res.ok ? 200 : 400 });
  } catch (err) {
    console.error("[POST /api/orders/payment]", err);
    return NextResponse.json({ ok: false, error: "Ödeme güncellenemedi" }, { status: 500 });
  }
}
