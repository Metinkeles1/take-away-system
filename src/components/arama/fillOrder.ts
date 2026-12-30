"use client";

import { toast } from "sonner";
import { orderSave, useOrderStore } from "@/store/orderStore";
import {
  hasContent,
  isFormSaving,
  parkCurrent,
  parkedOrders,
  phoneDigits,
  restoreParked,
} from "@/store/parkedOrders";
import type { CallFill, IncomingCall } from "@/lib/arama/types";

// EKRAN KÖPRÜSÜ: modülün sipariş formuna dokunduğu tek yer.

export { isFormSaving, parkCurrent };

/** "Yarım kalan siparişe dönüldü" uyarısı; arayan için form değişince kapanır. */
export const RESTORED_TOAST_ID = "yarim-siparis";

export function toFill({ phone, caller }: IncomingCall): CallFill {
  return {
    phone,
    address: caller.address,
    addressDetail: caller.addressDetail || undefined,
    addressId: caller.addressId,
  };
}

// ─── Formun durumu ──────────────────────────────────────────────────────────

export interface FormState {
  /** Girilmekte olan (ya da düzenlenen) bir sipariş var. */
  busy: boolean;
  editing: boolean;
  /** Formdaki numara (son 10 hane), eksikse "". */
  phone: string;
  address: string;
}

export function useFormState(): FormState {
  const busy = useOrderStore((s) => !!s.editingOrderId || hasContent(s.draft));
  const editing = useOrderStore((s) => !!s.editingOrderId);
  const phone = useOrderStore((s) => phoneDigits(s.draft.customer.phone));
  const address = useOrderStore((s) => s.draft.customer.address?.trim() ?? "");
  return { busy, editing, phone: phone.length === 10 ? phone : "", address };
}

// ─── Müşteriyi yazma ────────────────────────────────────────────────────────

/** Müşteriyi forma yazar; sepete dokunmaz. Bildirimde gösterilecek metni döner. */
export function fillDraft(fill: CallFill): string {
  const { setCustomer, setUpdateSavedAddress } = useOrderStore.getState();
  const base = { name: fill.phone, phone: fill.phone, addressId: fill.addressId };
  // Kayıtlı adresi olmayan arayanda formda yazılı adres korunur.
  setCustomer(
    fill.address ? { ...base, address: fill.address, addressDetail: fill.addressDetail } : base,
  );
  setUpdateSavedAddress(false);
  if (fill.address) return `Forma yazıldı: ${fill.address}`;
  return "Numara forma yazıldı, adresi kontrol edin";
}

/** Arayanı girilmekte olan siparişe yazar; yanlış basıldıysa "Geri al". */
export function attachToDraft(fill: CallFill): boolean {
  // Belki kaydolmuş siparişin müşterisi değişirse sunucudaki kayıt da değişirdi.
  if (orderSave.unsaved()) {
    toast.error("Formdaki siparişin kaydı belirsiz, müşterisi değiştirilemez", {
      description: "Önce onu tamamlayın ya da “Beklet, yeni sipariş aç” deyin.",
    });
    return false;
  }
  const { customer, updateSavedAddress } = useOrderStore.getState().draft;
  toast.success(fillDraft(fill), {
    duration: 10_000,
    action: {
      label: "Geri al",
      onClick: () => {
        const { draft } = useOrderStore.getState();
        // Bu arada başka siparişe geçildiyse ona dokunma.
        if (draft.customer.phone !== fill.phone || isFormSaving()) return;
        useOrderStore.setState({ draft: { ...draft, customer, updateSavedAddress } });
      },
    },
  });
  return true;
}

/**
 * Arayan için form açar. Formdaki sipariş silinmez, bekleyenlere alınır; arayanın
 * yarım kalmış siparişi varsa boş form yerine o gelir. null: form değiştirilemedi.
 */
export function startNewOrder(fill: CallFill): string | null {
  const phone = phoneDigits(fill.phone);
  const same = (p?: string) => phone.length === 10 && phoneDigits(p) === phone;
  const { draft, editingOrderId, resetDraft } = useOrderStore.getState();
  if (!editingOrderId) {
    if (same(draft.customer.phone)) return "Bu müşterinin siparişi zaten formda";
    if (hasContent(draft) && (isFormSaving() || !parkCurrent())) return null;
  }
  toast.dismiss(RESTORED_TOAST_ID);
  const waiting = parkedOrders.get().findLast((p) => same(p.draft.customer.phone));
  if (waiting) {
    restoreParked(waiting);
    if (!waiting.draft.customer.address?.trim()) fillDraft(fill);
    return "Müşterinin yarım kalan siparişine dönüldü";
  }
  resetDraft();
  return fillDraft(fill);
}

export function openFor(fill: CallFill): boolean {
  const done = startNewOrder(fill);
  if (done) toast.success(done);
  else toast.error("Formdaki sipariş bekletilemedi", { description: "Önce onu tamamlayın." });
  return done !== null;
}

// ─── Sayfa geçişinde bekleyen arayan ────────────────────────────────────────
// Yeni sipariş ekranı açılırken formu kendisi hazırlar; arayan burada bekler,
// CallPrefill ekran hazır olunca yazar.
// Ekran bir dakika içinde açılmadıysa vazgeçilmiştir; sonraki siparişe yazılmasın.
const PENDING_TTL_MS = 60_000;
let pending: { fill: CallFill; at: number } | null = null;

export function setPendingFill(fill: CallFill): void {
  pending = { fill, at: Date.now() };
}

export function takePendingFill(): CallFill | null {
  const p = pending;
  pending = null;
  return p && Date.now() - p.at < PENDING_TTL_MS ? p.fill : null;
}
