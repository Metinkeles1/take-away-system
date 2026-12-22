"use client";

import { useRef, useCallback, useEffect, useState } from "react";
import { useOrderStore } from "@/store/orderStore";
import { useRouter } from "next/navigation";
import { useReactToPrint } from "react-to-print";
import { getCustomerOpenAccounts } from "@/actions/orders";
import type {
  CustomerOpenAccounts,
  Order,
  OrderStatus,
  PaymentMethod,
  MealCardBrand,
  PaymentInfo,
} from "@/types";
import { toast } from "sonner";
import {
  OrderDetailHeader,
  OrderDetailsContent,
  ReceiptPreview,
} from "@/components/orders/detail";
import { subscribeOrders } from "@/lib/pusher/client";
import { printOrderAtKasa } from "@/actions/printStations";
import { PrintChoiceDialog, isTouchDevice, type PrintTarget } from "@/components/receipt/PrintChoiceDialog";

interface Props {
  initialOrder: Order;
}

export default function OrderDetailClient({ initialOrder }: Props) {
  const {
    updateOrderStatus,
    updateOrderPayment,
    collectOpenAccount,
    setOrderOpenAccount,
    setOrderCourier,
    orders,
    loadOrders,
  } = useOrderStore();
  const receiptRef = useRef<HTMLDivElement>(null);
  // Fiş önizleme aç/kapa — varsayılan gizli ki içerik tam genişlik alsın. Fiş
  // DOM'da kalır (yalnızca CSS ile gizlenir) → "Fişi Yazdır" her durumda çalışır.
  const [showReceipt, setShowReceipt] = useState(false);

  // Store'da varsa güncel hali, yoksa server'dan gelen initial veriyi kullan
  const order = orders.find((o) => o.id === initialOrder.id) ?? initialOrder;

  // Müşterinin DİĞER ödenmemiş siparişleri — fişte "Eski Açık Hesap" dökümü için.
  // Bu siparişin kendisi açık hesapsa kendini saymamak için id ile filtrelenir.
  // Tahsilat/ödeme değişince yeniden çekilsin diye paymentStatus de bağımlılıkta.
  const [openAccounts, setOpenAccounts] = useState<CustomerOpenAccounts | null>(
    null,
  );
  useEffect(() => {
    let alive = true;
    void (async () => {
      const res = await getCustomerOpenAccounts(order.customer.phone ?? "");
      if (!alive) return;
      const others = res?.orders.filter((o) => o.id !== order.id) ?? [];
      setOpenAccounts(
        others.length
          ? {
              count: others.length,
              total: others.reduce((s, o) => s + o.total, 0),
              orders: others,
            }
          : null,
      );
    })();
    return () => {
      alive = false;
    };
  }, [order.id, order.customer.phone, order.paymentStatus]);

  // Gerçek zamanlı: kurye teslim edince / durum değişince bu sayfa da anında
  // güncellensin. (Liste sayfasında vardı, detayda yoktu — teslim edilen sipariş
  // burada eski statüde kalıyordu.) Pusher asıl mekanizma; sekmeye geri dönünce
  // tek sefer yenileme ise arka plandayken kaçmış olabilecek olayı toparlar.
  useEffect(() => {
    const onFocus = () => void loadOrders();
    window.addEventListener("focus", onFocus);
    const unsubscribe = subscribeOrders(() => void loadOrders());
    return () => {
      window.removeEventListener("focus", onFocus);
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePrint = useReactToPrint({
    contentRef: receiptRef,
    documentTitle: `Siparis-${order.orderNumber}`,
  });

  // Telefonda "Yazdır": fiş kasadaki yazıcıdan mı bu cihazdan mı, sorulur.
  const [printChoiceOpen, setPrintChoiceOpen] = useState(false);
  const onPrint = useCallback(() => {
    if (isTouchDevice()) setPrintChoiceOpen(true);
    else void handlePrint();
  }, [handlePrint]);
  const onPrintChoice = useCallback(
    async (t: PrintTarget) => {
      if (t === "device") return void handlePrint();
      const r = await printOrderAtKasa(order.id).catch(() => ({ ok: false, error: undefined }));
      if (r.ok) toast.success("Fiş kasaya gönderildi");
      else toast.error(r.error ?? "Fiş kasaya gönderilemedi");
    },
    [handlePrint, order.id],
  );

  // Yazım kaydolduysa mesaj ver (hata uyarısını store gösterir). Eski sipariş
  // listede yoksa ekran sunucudan gelen veriyi gösterir → onu tazele.
  const router = useRouter();
  const inList = orders.some((o) => o.id === order.id);
  const confirmSaved = useCallback(
    async (write: Promise<boolean>, message: string): Promise<boolean> => {
      const saved = await write;
      if (saved) {
        toast.success(message);
        if (!inList) router.refresh();
      }
      return saved;
    },
    [inList, router],
  );

  const handleStatusChange = useCallback(
    (status: OrderStatus) => {
      void confirmSaved(updateOrderStatus(order.id, status), "Durum güncellendi");
    },
    [order.id, updateOrderStatus, confirmSaved]
  );

  const handlePaymentUpdate = useCallback(
    (newPayment: {
      method: PaymentMethod;
      mealCardBrand?: MealCardBrand;
      ibanName?: string;
      ibanNumber?: string;
    }) => confirmSaved(updateOrderPayment(order.id, newPayment), "Ödeme yöntemi güncellendi"),
    [order.id, updateOrderPayment, confirmSaved]
  );

  const handleCollect = useCallback(
    async (payment: PaymentInfo, amount: number, note?: string) => {
      await confirmSaved(collectOpenAccount(order.id, payment, amount, note), "Tahsil edildi");
    },
    [order.id, collectOpenAccount, confirmSaved]
  );

  const handleToggleOpen = useCallback(
    async (open: boolean) => {
      await confirmSaved(
        setOrderOpenAccount(order.id, open),
        open ? "Açık hesaba alındı" : "Açık hesaptan çıkarıldı",
      );
    },
    [order.id, setOrderOpenAccount, confirmSaved]
  );

  const handleCourierChange = useCallback(
    (courier: string | null) => {
      void confirmSaved(
        setOrderCourier(order.id, courier),
        courier ? `${courier} atandı` : "Kurye ataması kaldırıldı",
      );
    },
    [order.id, setOrderCourier, confirmSaved]
  );

  return (
    <main className="h-full flex flex-col px-4 pt-4 pb-4 md:px-6 md:pt-5 lg:px-8 lg:pt-6 overflow-hidden">
      <OrderDetailHeader
        order={order}
        onPrint={onPrint}
        onToggleOpen={handleToggleOpen}
        showReceipt={showReceipt}
        onToggleReceipt={() => setShowReceipt((v) => !v)}
      />

      {/* İki sütun: Sol içerik, Sağ fiş (aç/kapa). Fiş gizliyken içerik tam genişlik. */}
      <div className="flex-1 min-h-0 flex gap-6">
        <OrderDetailsContent
          order={order}
          onStatusChange={handleStatusChange}
          onPaymentUpdate={handlePaymentUpdate}
          onCollect={handleCollect}
          onToggleOpen={handleToggleOpen}
          onCourierChange={handleCourierChange}
        />

        <ReceiptPreview
          ref={receiptRef}
          order={order}
          onPrint={onPrint}
          openAccounts={openAccounts}
          collapsed={!showReceipt}
        />
      </div>
      <PrintChoiceDialog
        open={printChoiceOpen}
        onOpenChange={setPrintChoiceOpen}
        onChoose={(t) => void onPrintChoice(t)}
      />
    </main>
  );
}
