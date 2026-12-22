import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import {
  setOrderPaymentMethod,
  setOrderPaymentStatus,
  updateOrderStatus,
} from "@/actions/orders";
import { collectAtDoor } from "@/lib/orders/collections";
import { isDoorMethod } from "@/lib/orders/paymentSplit";
import { notifyOrdersChanged } from "@/lib/pusher/server";
import type { MealCardBrand, PaymentMethod } from "@/types";

// Kurye "Teslim Et" için özel endpoint. Kurye sayfası bu isteği BEKLER; başarılı
// yanıt alınca WhatsApp'ı açar. Böylece durum güvenilir biçimde "delivered" yazılır.
// (Konum pinleme ayrı bir akış — "Konumu Pinle" butonu doğrudan saveDeliveryLocation
// server action'ını çağırır; burada GPS işlenmez.)
//
// openAccount=true: kurye kapıda ödeme alamadı → sipariş teslim edilir AMA "açık
// hesap" (ödenmedi) olarak işaretlenir; /open-accounts sayfasından sonra tahsil edilir.
// Aksi halde ödeme alındı demektir: sipariş zaten açık hesaptaysa (tahsil için
// tekrar kuryeye verilmişse) kapanır; settleOpenAccounts=true ise müşterinin TÜM
// açık hesapları kapanır. İkisi de kurye adıyla tahsilat kaydına yazılır.
//
// payment: kuryenin seçtiği ama sunucuya yazıldığı henüz doğrulanmamış yöntem.
// Teslimden ÖNCE yazılır; yazılamazsa teslim de olmaz (kurye tekrar dener) —
// yoksa nakit alınan sipariş "Kart" olarak kapanıyordu.
export async function POST(req: Request) {
  try {
    const { id, openAccount, settleOpenAccounts, courier, payment } = (await req.json()) as {
      id?: string;
      openAccount?: boolean;
      settleOpenAccounts?: boolean;
      courier?: string;
      payment?: { method: PaymentMethod; mealCardBrand?: MealCardBrand };
    };
    if (!id) {
      return NextResponse.json({ ok: false, error: "id gerekli" }, { status: 400 });
    }
    if (payment && isDoorMethod(payment.method)) {
      const pay = await setOrderPaymentMethod(id, payment.method, payment.mealCardBrand);
      if (!pay.ok) return NextResponse.json(pay, { status: 400 });
    }
    // Teslim eden kuryeyi siparişe damgala (geçmişte "kim teslim etti" görünsün).
    const res = await updateOrderStatus(id, "delivered", courier);
    if (res.ok && openAccount) {
      const acc = await setOrderPaymentStatus(id, "open");
      if (!acc.ok) return NextResponse.json(acc, { status: 400 });
    } else if (res.ok) {
      const acc = await collectAtDoor({ orderId: id, courier, includeOld: !!settleOpenAccounts });
      if (!acc.ok) return NextResponse.json(acc, { status: 400 });
      if (acc.applied > 0) {
        revalidatePath("/open-accounts");
        await notifyOrdersChanged("payment-changed");
      }
    }
    return NextResponse.json(res, { status: res.ok ? 200 : 400 });
  } catch (err) {
    console.error("[POST /api/orders/deliver]", err);
    return NextResponse.json({ ok: false, error: "Teslim güncellenemedi" }, { status: 500 });
  }
}
