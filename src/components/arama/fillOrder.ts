"use client";

import { hasPendingOrderSave, useOrderStore } from "@/store/orderStore";
import type { CallFill, IncomingCall } from "@/lib/arama/types";
import type { OrderDraft } from "@/types";
import { createLocalList } from "./localList";

// EKRAN KÖPRÜSÜ: modülün sipariş formuna dokunduğu tek yer.

export function toFill({ phone, caller }: IncomingCall): CallFill {
  return {
    phone,
    address: caller.address,
    addressDetail: caller.addressDetail || undefined,
    addressId: caller.addressId,
  };
}

const digits = (s?: string) => (s ?? "").replace(/\D/g, "").slice(-10);

const hasContent = (d: OrderDraft) =>
  d.items.length > 0 || !!d.customer.phone?.trim() || !!d.customer.address?.trim();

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
  const phone = useOrderStore((s) => digits(s.draft.customer.phone));
  const address = useOrderStore((s) => s.draft.customer.address?.trim() ?? "");
  return { busy, editing, phone: phone.length === 10 ? phone : "", address };
}

/**
 * Formdaki sipariş kaydediliyor, kaydı belirsiz kaldı ya da kaydedildi ve fişi
 * basılıyor. Bu sırada bekletilirse aynı sipariş ikinci kez kaydolabilir.
 */
export function isFormSaving(): boolean {
  const { draft, orders } = useOrderStore.getState();
  if (hasPendingOrderSave()) return true;
  return draft.items.length > 0 && orders.some((o) => o.items === draft.items);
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

/** Boş form açıp müşteriyi yazar. */
export function startNewOrder(fill: CallFill): string {
  useOrderStore.getState().resetDraft();
  return fillDraft(fill);
}

// ─── Bekletilen siparişler (bu cihazda) ─────────────────────────────────────

export interface ParkedOrder {
  id: string;
  at: number;
  draft: OrderDraft;
}

export const parkedOrders = createLocalList<ParkedOrder>("arama:bekleyen-siparis");

function park(draft: OrderDraft): boolean {
  return parkedOrders.set([...parkedOrders.get(), { id: crypto.randomUUID(), at: Date.now(), draft }]);
}

/** Formdaki siparişi saklar. false: saklanamadı, forma dokunulmamalı. */
export function parkCurrent(): boolean {
  const { draft, editingOrderId } = useOrderStore.getState();
  if (editingOrderId) return false;
  return !hasContent(draft) || park(draft);
}

export function dropParked(id: string): void {
  parkedOrders.set(parkedOrders.get().filter((p) => p.id !== id));
}

export function restoreParked(order: ParkedOrder): string {
  useOrderStore.setState({ draft: order.draft, editingOrderId: null, editingPayment: null });
  dropParked(order.id);
  return "Bekleyen siparişe dönüldü";
}

// ─── Telefondaki bildirim açık sekmeyi yeniden yüklerse ─────────────────────
// Yarım sipariş sayfayla birlikte silinirdi: çıkarken sekmeye yazılır, sayfa
// bildirimden açıldıysa bekleyenlere alınır (bkz. CallPrefill).
const RESCUE_KEY = "arama:cikarken";
const RESCUE_TTL_MS = 60_000;

export function saveForRescue(): void {
  const { draft, editingOrderId } = useOrderStore.getState();
  if (editingOrderId || !hasContent(draft) || isFormSaving()) return;
  try {
    sessionStorage.setItem(RESCUE_KEY, JSON.stringify({ at: Date.now(), draft }));
  } catch {
    // saklanamadı: bugünkü davranış, sayfa yenilenince form boşalır
  }
}

export function takeRescued(parkIt: boolean): boolean {
  try {
    const raw = sessionStorage.getItem(RESCUE_KEY);
    sessionStorage.removeItem(RESCUE_KEY);
    if (!raw || !parkIt) return false;
    const { at, draft } = JSON.parse(raw) as { at: number; draft: OrderDraft };
    return Date.now() - at < RESCUE_TTL_MS && park(draft);
  } catch {
    return false;
  }
}

// ─── Sayfa geçişinde bekleyen iş ────────────────────────────────────────────
// Yeni sipariş ekranı açılırken taslağı sıfırlar; bu yüzden form işlemi burada
// bekler ve CallPrefill sıfırlamadan sonra çalıştırır.
type FormWork = () => string;
let pending: FormWork | null = null;

export function setPendingWork(work: FormWork): void {
  pending = work;
}

export function takePendingWork(): FormWork | null {
  const work = pending;
  // Hemen silinmez: geliştirme modunda React effect'i art arda iki kez çalıştırır.
  setTimeout(() => {
    if (pending === work) pending = null;
  }, 0);
  return work;
}
