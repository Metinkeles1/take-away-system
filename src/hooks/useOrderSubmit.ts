"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useReactToPrint } from "react-to-print";
import { toast } from "sonner";
import { DetachedSaveError, orderSave, useOrderStore } from "@/store/orderStore";
import { leaveNewOrder, parkUnsaved } from "@/store/parkedOrders";
import { printOrderAtKasa, sendOrderToStations } from "@/actions/printStations";
import type { DebtPrintMode } from "@/types";

interface UseOrderSubmitResult {
  isSubmitting: boolean;
  receiptRef: React.RefObject<HTMLDivElement | null>;
  /** Yeni sipariş tamamla. alsoPrint=true: bu cihazdan yazdır; "kasa": fiş kasadaki programdan. */
  onComplete: (alsoPrint: boolean | "kasa", debtMode?: DebtPrintMode) => Promise<void>;
  /** Düzenleme modunda değişiklikleri kaydet. */
  onSaveEdit: () => Promise<void>;
  /** Düzenlemeyi iptal et — draft'ı sıfırla, geri dön. */
  onCancel: () => void;
}

const onNewOrderPage = () => window.location.pathname === "/orders/new";

// Sipariş tamamla/güncelle/iptal akışlarının tek noktası. UI'dan ayrı,
// rota değişimi + toast + print orkestrasyonu burada toplanır.
export function useOrderSubmit(): UseOrderSubmitResult {
  const router = useRouter();
  const completeOrder = useOrderStore((s) => s.completeOrder);
  const saveEdit = useOrderStore((s) => s.saveEdit);
  const resetDraft = useOrderStore((s) => s.resetDraft);
  const setPayment = useOrderStore((s) => s.setPayment);
  const editingOrderId = useOrderStore((s) => s.editingOrderId);
  const draftPaymentMethod = useOrderStore((s) => s.draft.payment.method);

  const receiptRef = useRef<HTMLDivElement>(null);
  const handlePrint = useReactToPrint({
    contentRef: receiptRef,
    documentTitle: "Siparis-Fis",
  });

  const [isSubmitting, setIsSubmitting] = useState(false);

  const onComplete = useCallback(
    async (alsoPrint: boolean | "kasa", debtMode: DebtPrintMode = "detail") => {
      if (isSubmitting) return;
      // Defansif: edit modunda yeni sipariş oluşturulmasın (duplicate'i önler)
      if (editingOrderId) {
        console.warn("[useOrderSubmit] onComplete edit modunda çağrıldı");
        return;
      }
      // Kayıt sürerken ekrandan çıkıp dönen kullanıcı düğmeyi yine açık görür.
      if (orderSave.isSending()) {
        toast.info("Siparişin kaydı sürüyor, birkaç saniye bekleyin");
        return;
      }
      const alreadySaved = orderSave.savedId();
      if (alreadySaved) {
        toast.info("Bu sipariş zaten kaydedildi");
        resetDraft();
        router.push(`/orders/${alreadySaved}`);
        return;
      }
      setIsSubmitting(true);
      if (!draftPaymentMethod) {
        setPayment({ method: "cash" });
      }
      try {
        const order = await completeOrder();
        if (!order) {
          toast.error("Lütfen müşteri ve ödeme bilgilerini doldurun.");
          setIsSubmitting(false);
          return;
        }
        toast.success(`#${order.orderNumber} numaralı sipariş alındı!`);
        if (alsoPrint) {
          // Mutfak istasyonları açıksa ocak/fırın fişleri kasa programından
          // basılır (beklemeden); kasa fişi aşağıda tarayıcıdan.
          void sendOrderToStations(order.id)
            .then((r) => {
              if (!r.ok) toast.error(r.error ?? "Mutfak fişleri gönderilemedi");
            })
            .catch(() => toast.error("Mutfak fişleri gönderilemedi"));
          if (alsoPrint === "kasa") {
            // Telefondan: kasa fişi de kasadaki programdan basılır.
            const r = await printOrderAtKasa(order.id, debtMode).catch(() => ({ ok: false, error: undefined }));
            if (r.ok) toast.success("Fiş kasaya gönderildi");
            else toast.error(r.error ?? "Fiş kasaya gönderilemedi");
          } else if (!receiptRef.current) {
            // Kayıt sürerken ekrandan çıkıldı: basılacak fiş artık ekranda yok.
            toast.warning("Fiş basılmadı", {
              description: `#${order.orderNumber} kaydedildi ama ekrandan çıkıldığı için fişi basılamadı.`,
              duration: 20_000,
              action: { label: "Siparişi aç", onClick: () => router.push(`/orders/${order.id}`) },
            });
          } else {
            // Print bitsin (veya iptal edilsin), receiptRef unmount olmadan önce
            try {
              await handlePrint();
            } catch {
              // print iptal edilmiş olabilir — sipariş yine de tamamlandı
            }
          }
        }
        // Bu arada form başka siparişe geçtiyse ona, kullanıcı başka sayfaya
        // geçtiyse sayfasına dokunma.
        if (orderSave.savedId() !== order.id) return;
        resetDraft();
        if (onNewOrderPage()) router.push(`/orders/${order.id}`);
      } catch (e) {
        const detached = e instanceof DetachedSaveError;
        if (detached || !onNewOrderPage()) {
          if (detached) parkUnsaved(e.draft, e.save);
          else leaveNewOrder();
          toast.error("Sipariş kaydedilemedi", {
            description: "Üstteki Bekleyen siparişlerde duruyor. Dönüp tekrar tamamlayın, iki kez kaydolmaz.",
            duration: 20_000,
          });
          setIsSubmitting(false);
          return;
        }
        toast.error("Sipariş kaydedilemedi", {
          description: `${e instanceof Error ? e.message : "Beklenmeyen hata"}. Girdiğiniz bilgiler duruyor; tekrar deneyin, sipariş iki kez kaydolmaz.`,
          duration: 10_000,
        });
        setIsSubmitting(false);
      }
    },
    [
      completeOrder,
      draftPaymentMethod,
      editingOrderId,
      handlePrint,
      isSubmitting,
      resetDraft,
      router,
      setPayment,
    ],
  );

  const onSaveEdit = useCallback(async () => {
    if (isSubmitting || !editingOrderId) return;
    setIsSubmitting(true);
    try {
      const result = await saveEdit();
      if (!result.ok) {
        toast.error("Değişiklikler kaydedilemedi", {
          description: `${result.error ?? "Beklenmeyen hata"}. Yaptığınız değişiklikler ekranda duruyor.`,
          duration: 10_000,
        });
        setIsSubmitting(false);
        return;
      }
      toast.success("Sipariş güncellendi");
      // Draft'ı OrderEditor unmount'ta temizler.
      router.replace(`/orders/${editingOrderId}`);
    } catch {
      toast.error("Güncelleme sırasında bir hata oluştu.");
      setIsSubmitting(false);
    }
  }, [editingOrderId, isSubmitting, router, saveEdit]);

  const onCancel = useCallback(() => {
    const id = editingOrderId;
    resetDraft();
    if (id) router.push(`/orders/${id}`);
    else router.back();
  }, [editingOrderId, resetDraft, router]);

  return { isSubmitting, receiptRef, onComplete, onSaveEdit, onCancel };
}
