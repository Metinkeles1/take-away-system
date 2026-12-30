"use client";

import { createLocalList } from "@/lib/localList";
import type { OrderDraft } from "@/types";
import { toast } from "sonner";
import { orderSave, useOrderStore, type UnsavedOrder } from "./orderStore";

// Yarım kalan siparişler (bu cihazda, localStorage). Sipariş ya formdadır ya
// burada, ikisinde birden olmaz: iki sekmede aynı sipariş iki kez kaydolmasın.
export interface ParkedOrder {
  id: string;
  at: number;
  draft: OrderDraft;
  /** Ekrandan çıkılınca kendiliğinden saklandı: ekran açılınca forma geri gelir. */
  left?: boolean;
  /** Kaydı denendi, sonucu belirsiz: aynı kimlikle denenir, iki kez kaydolmaz. */
  save?: UnsavedOrder;
}

const AUTO_RESTORE_MS = 12 * 3_600_000; // dünün siparişi forma kendiliğinden gelmesin

export const parkedOrders = createLocalList<ParkedOrder>("arama:bekleyen-siparis");

export const phoneDigits = (s?: string) => (s ?? "").replace(/\D/g, "").slice(-10);

export const hasContent = (d: OrderDraft) =>
  d.items.length > 0 || !!d.customer.phone?.trim() || !!d.customer.address?.trim();

/** Formdaki siparişin isteği yolda ya da kaydedildi, fişi basılıyor: forma dokunma. */
export const isFormSaving = (): boolean => orderSave.isSending() || orderSave.savedId() !== null;

function currentEntry(left: boolean): ParkedOrder {
  const { draft } = useOrderStore.getState();
  return { id: crypto.randomUUID(), at: Date.now(), draft, left, save: orderSave.unsaved() ?? undefined };
}

function park(entry: ParkedOrder): boolean {
  return parkedOrders.set([...parkedOrders.get(), entry]);
}

/** Formdaki siparişi saklar. false: saklanamadı, forma dokunulmamalı. */
export function parkCurrent(): boolean {
  const { draft, editingOrderId } = useOrderStore.getState();
  if (editingOrderId) return false;
  return !hasContent(draft) || park(currentEntry(false));
}

/** Kaydı başarısız olan ama artık formda olmayan sipariş. */
export function parkUnsaved(draft: OrderDraft, save: UnsavedOrder): void {
  park({ id: crypto.randomUUID(), at: Date.now(), draft, save });
}

export function dropParked(id: string): void {
  parkedOrders.set(parkedOrders.get().filter((p) => p.id !== id));
}

/** Bekleyen siparişi forma koyar; formdaki sipariş önceden saklanmış olmalı. */
export function restoreParked(order: ParkedOrder): void {
  useOrderStore.getState().resetDraft();
  useOrderStore.setState({ draft: order.draft });
  if (order.save) {
    orderSave.adopt(order.save);
    toast.warning("Bu siparişin kaydı yarıda kalmıştı", {
      description: "Tekrar “Tamamla” deyin; daha önce kaydolduysa ikinci kez kaydolmaz.",
      duration: 15_000,
    });
  }
  dropParked(order.id);
}

/** Yeni sipariş ekranı açılınca bu sipariş forma gelsin. */
export function restoreOnOpen(id: string): void {
  parkedOrders.set(
    parkedOrders.get().map((p) => (p.id === id ? { ...p, at: Date.now(), left: true } : { ...p, left: false })),
  );
}

// ─── Yeni sipariş ekranının açılışı ve kapanışı ─────────────────────────────

/** true: yarım kalan sipariş forma geri geldi. */
export function openNewOrder(): boolean {
  const { draft, editingOrderId, resetDraft } = useOrderStore.getState();
  // Kaydı süren ya da saklanamayan sipariş bellekte bırakılmıştı.
  if (!editingOrderId && hasContent(draft)) return false;
  resetDraft();
  const last = parkedOrders.get().findLast((p) => p.left);
  if (!last || Date.now() - last.at > AUTO_RESTORE_MS) return false;
  restoreParked(last);
  return true;
}

export function leaveNewOrder(): void {
  const { draft, resetDraft } = useOrderStore.getState();
  // Kaydedilmiş sipariş saklanmaz: geri gelirse ikinci kez kaydolurdu.
  if (hasContent(draft) && !orderSave.savedId()) {
    // Kayıt sürerken dokunma: sonucu useOrderSubmit ele alır.
    if (orderSave.isSending() || !park(currentEntry(true))) return;
  }
  resetDraft();
}

// ─── Açık formun yedeği ─────────────────────────────────────────────────────
// Sayfa düzgün kapanırsa form bekleyenlere alınır. Telefon tarayıcıyı arkada
// kapatırsa ya da tarayıcı çökerse haber gelmez; bu yüzden form yazıldıkça ayrı
// bir listeye yedeklenir. Her açık form bir tarayıcı kilidi (Web Locks) tutar:
// kilidi kalmamış yedek ölmüş bir sayfanındır, başka sekmede açık olan değildir.
const openForms = createLocalList<ParkedOrder>("siparis:acik-form");
const lockName = (id: string) => `siparis-formu:${id}`;
const BACKUP_DELAY_MS = 400;

const locks = () => (typeof navigator === "undefined" ? undefined : navigator.locks);

/** Yeni sipariş ekranı açıkken formu korur; dönen işlev bırakır. */
export function guardForm(): () => void {
  const formId = crypto.randomUUID();
  const others = () => openForms.get().filter((p) => p.id !== formId);
  let owned = false;
  let stopped = false;
  let release = () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let parkedId: string | null = null; // sayfa kapanırken bekleyenlere alındı

  const worthKeeping = () => {
    const { draft, editingOrderId } = useOrderStore.getState();
    return !editingOrderId && hasContent(draft) && !orderSave.savedId();
  };
  const backup = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    // parkedId: tarayıcı pagehide'dan SONRA visibilitychange de yollar; o sırada
    // yedek yazılırsa aynı sipariş iki kez kurtarılırdı.
    if (!owned || stopped || parkedId) return;
    const rest = others();
    if (worthKeeping()) openForms.set([...rest, { ...currentEntry(true), id: formId }]);
    else if (rest.length !== openForms.get().length) openForms.set(rest);
  };
  const dropBackup = () => {
    if (openForms.get().some((p) => p.id === formId)) openForms.set(others());
  };

  void locks()
    ?.request(lockName(formId), () => {
      if (stopped) return;
      owned = true;
      backup();
      return new Promise<void>((resolve) => (release = resolve));
    })
    .catch(() => {});

  const unsubscribe = useOrderStore.subscribe((s, prev) => {
    if (s.draft !== prev.draft) timer ??= setTimeout(backup, BACKUP_DELAY_MS);
  });
  const onVisibility = () => document.hidden && backup();

  const onHide = () => {
    if (!worthKeeping()) return dropBackup();
    const entry = currentEntry(true);
    if (!park(entry)) return;
    parkedId = entry.id;
    dropBackup();
  };
  // Tarayıcı sayfayı bellekten geri getirdi: form duruyor, kopyası fazla.
  const onShow = () => {
    if (!parkedId) return;
    dropParked(parkedId);
    parkedId = null;
    backup();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onHide);
  window.addEventListener("pageshow", onShow);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    unsubscribe();
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onHide);
    window.removeEventListener("pageshow", onShow);
    dropBackup();
    release();
  };
}

/** Aniden kapanmış sayfaların formlarını bekleyenlere alır. */
export async function recoverForms(): Promise<void> {
  const manager = locks();
  if (!manager || openForms.get().length === 0) return;
  // Tek seferde bir sekme: iki sekme aynı formu iki kez kurtarmasın.
  await manager
    .request("siparis-formu-kurtar", async () => {
      const seen = openForms.get().map((p) => p.id);
      const held = new Set((await manager.query()).held?.map((l) => l.name));
      const dead = openForms.get().filter((p) => seen.includes(p.id) && !held.has(lockName(p.id)));
      if (dead.length === 0 || !parkedOrders.set([...parkedOrders.get(), ...dead])) return;
      openForms.set(openForms.get().filter((p) => !dead.some((d) => d.id === p.id)));
    })
    .catch(() => {});
}
