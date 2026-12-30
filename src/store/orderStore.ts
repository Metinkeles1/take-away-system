import { create } from "zustand";
import {
  type Order,
  type OrderDraft,
  type CustomerInfo,
  type PaymentInfo,
  type OrderStatus,
  type Product,
  type SavedCustomer,
  type PortionOption,
  type OrderItem,
  type ItemOptionChoice,
  type ItemOptionGroup,
  type DiscountInput,
} from "@/types";
import {
  orderItemKey,
  orderItemUnitPrice,
  orderItemLineTotal,
  isPlainItem,
  newLineId,
} from "@/lib/orders/items";
import { toggleOption } from "@/lib/orders/itemOptions";

import {
  updateOrderStatus as dbUpdateStatus,
  updateOrderPayment as dbUpdatePayment,
  collectOpenAccount as dbCollectOpenAccount,
  setOrderPaymentStatus as dbSetPaymentStatus,
  getOrders,
  type OrdersPeriod,
} from "@/actions/orders";
import { setOrderCourier as dbSetOrderCourier } from "@/actions/courier";
import { getSavedCustomers } from "@/actions/customers";
import { buildOrderFromDraft, calcSubtotal } from "@/lib/orders/factory";
import { samePayment } from "@/lib/orders/paymentSplit";
import { postJson, wait, type PostResult } from "@/lib/postJson";
import { calcDiscountAmount, resolveDiscount } from "@/lib/orders/discount";
import { toast } from "sonner";

// ─── Sipariş yükleme hatası: uyarı + otomatik yeniden deneme ──────────────────
// Sunucu geçici olarak hata verirse (ör. deploy anında veritabanı bağlantısı)
// liste boş kalmasın: mevcut siparişler korunur, kullanıcı tek bir uyarı görür
// ve yükleme artan aralıklarla arka planda yeniden denenir. Başarılı ilk
// yüklemede uyarı kapanır ve sayaç sıfırlanır.
const LOAD_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000];
const LOAD_ERROR_TOAST_ID = "orders-load-error";

const STALE_RELOAD_KEY = "stale-deploy-reload-at";
const STALE_RELOAD_COOLDOWN_MS = 60_000;

/** Eski sürüm sayfası mı? Öyleyse (60 sn'de en fazla bir kez) sayfayı yeniler. */
function reloadIfStaleDeploy(err: unknown): boolean {
  if (typeof window === "undefined") return false;
  const msg = err instanceof Error ? err.message : String(err);
  if (!/unexpected response was received from the server|Server Action .* was not found/i.test(msg)) {
    return false;
  }
  try {
    const last = Number(sessionStorage.getItem(STALE_RELOAD_KEY) ?? 0);
    if (Date.now() - last < STALE_RELOAD_COOLDOWN_MS) return false;
    sessionStorage.setItem(STALE_RELOAD_KEY, String(Date.now()));
  } catch {
    // sessionStorage kapalıysa yine de bir kez yenilemeyi dene
  }
  window.location.reload();
  return true;
}
const LOAD_TOAST_AFTER_FAILURES = 2;
let loadRetryTimer: ReturnType<typeof setTimeout> | null = null;
let loadFailures = 0;
// Aynı anda tek yükleme: sekme uyanınca focus + Pusher yeniden bağlanma +
// polling birlikte tetikleniyor; paralel istekler aynı kopmada birlikte düşüp
// sayacı tek seferde 2'ye çıkarıyor ve uyarı boşuna açılıyordu. Yükleme
// sürerken gelen çağrılar bir "tekrar" işaretine dönüşür (veri yine tazelenir).
let loadInflight: Promise<void> | null = null;
let loadRerunQueued = false;

function clearLoadRetry() {
  if (loadRetryTimer) clearTimeout(loadRetryTimer);
  loadRetryTimer = null;
}

// ─── Sipariş kaydı: yeniden deneme ───────────────────────────────────────────
// Bağlantı koptuğunda sipariş sunucuya yazılmış ama cevap gelmemiş olabilir.
// Bu taslağın kimliği başarıya kadar saklanır; tekrar denemeler aynı id ile
// gider → çift sipariş oluşmaz. sent: İLK gönderilen içerik — sunucuda
// kayıtlı olabilecek en eski hal; taslak ondan farklıysa kayıt güncellenir.
// changed: bir kez farklı içerik gönderildiyse artık hep güncelleme istenir.
export interface UnsavedOrder {
  id: string;
  orderNumber: number;
  sent: string;
  changed: boolean;
}
let unsavedOrder: UnsavedOrder | null = null;
let sendingId: string | null = null; // formdaki siparişin isteği şu an yolda
let savedId: string | null = null; // formdaki sipariş kaydedildi (fişi basılıyor)

function clearSaveState() {
  unsavedOrder = null;
  sendingId = null;
  savedId = null;
}

/** Kayıt başarısız oldu ama form o arada başka siparişe geçmişti. */
export class DetachedSaveError extends Error {
  constructor(message: string, readonly draft: OrderDraft, readonly save: UnsavedOrder) {
    super(message);
  }
}

// Formdaki siparişin kayıt durumu. Taslak başka yere taşınırken unsaved da onunla
// gitmeli; yoksa sipariş yeni kimlikle iki kez kaydolabilir (bkz. parkedOrders).
export const orderSave = {
  unsaved: () => unsavedOrder,
  isSending: () => sendingId !== null,
  savedId: () => savedId,
  adopt: (save: UnsavedOrder | null) => {
    unsavedOrder = save;
  },
};

// Sipariş yazımı: bağlantı koparsa iki kez daha dener (istekler tekrara dayanıklı).
const SAVE_RETRY_DELAYS_MS = [1_000, 3_000];
const SAVE_RETRY_TOAST_ID = "order-save-retry";

async function postWithRetry<T extends PostResult>(url: string, body: unknown): Promise<T | PostResult> {
  let result = await postJson<T>(url, body);
  for (const delay of SAVE_RETRY_DELAYS_MS) {
    if (result.ok || result.rejected) break;
    toast.loading("Bağlantı sorunu, sipariş tekrar gönderiliyor…", { id: SAVE_RETRY_TOAST_ID });
    await wait(delay);
    result = await postJson<T>(url, body);
  }
  toast.dismiss(SAVE_RETRY_TOAST_ID);
  return result;
}

// ─── Store State ──────────────────────────────────────────────────────────────
interface OrderStore {
  // Aktif sipariş taslağı
  draft: OrderDraft;

  // Düzenleme modu — null ise yeni sipariş, dolu ise mevcut siparişin id'si
  editingOrderId: string | null;

  // Düzenlemeye başlarkenki ödeme — değişmediyse kaydederken gönderilmez.
  editingPayment: PaymentInfo | null;

  // Tamamlanmış siparişler (geçmiş)
  orders: Order[];

  // Seçili liste dönemi (today/week/month/all). Sessiz yenilemeler bunu kullanır.
  ordersPeriod: OrdersPeriod;

  // Kayıtlı müşteriler
  savedCustomers: SavedCustomer[];

  // Yükleme durumu
  isLoading: boolean;

  // İç durum: optimistic statü değişikliği sunucu tarafından henüz teyit
  // edilmemiş siparişler. loadOrders'ın bir yarış durumunda taze (ama eski)
  // veriyle optimistic'i ezmesini engeller.
  pendingStatus: Record<string, OrderStatus>;

  // ── Draft aksiyonlar ──────────────────────────────────────────────────────
  addItem: (product: Product) => void;
  addItemWithPortion: (product: Product, portion: PortionOption) => void;
  removeItem: (itemKey: string) => void;
  updateQuantity: (itemKey: string, quantity: number) => void;
  // Ürün kartındaki "−": o ürünün sepetteki satırından 1 adet düşer.
  decrementProduct: (productId: string) => void;
  updateItemNote: (itemKey: string, note: string) => void;
  // Seçeneği aç/kapat; tek seçimli grupta kardeşini kaldırır, ücretliyse
  // satır tutarını günceller.
  toggleItemOption: (itemKey: string, option: ItemOptionChoice, group: ItemOptionGroup) => void;
  // Satırdan 1 adedi ayrı satıra alır (biri soğansız olacaksa); yeni satırın
  // anahtarını döner. Adet 1 ise null.
  splitItem: (itemKey: string) => string | null;
  // Satırı ikram yap / ikramdan çıkar (tutar 0 ↔ normal fiyat).
  toggleComplimentary: (itemKey: string) => void;
  setCustomer: (customer: Partial<CustomerInfo>) => void;
  setUpdateSavedAddress: (value: boolean) => void;
  setPayment: (payment: Partial<PaymentInfo>) => void;
  setNotes: (notes: string) => void;
  // Sepet indirimi (yüzde/tutar); null indirimi kaldırır.
  setDiscount: (discount: DiscountInput | null) => void;

  // ── Hesaplamalar (geriye dönük uyumluluk — bileşenlerde selectSubtotal/selectTotal kullanın) ──
  getSubtotal: () => number;
  getDeliveryFee: () => number;
  getTotal: () => number;

  // ── Sipariş tamamla / sıfırla ─────────────────────────────────────────────
  completeOrder: () => Promise<Order | null>;
  resetDraft: () => void;

  // ── Düzenleme modu ────────────────────────────────────────────────────────
  loadOrderForEdit: (order: Order) => void;
  saveEdit: () => Promise<{ ok: boolean; id?: string; error?: string }>;

  // ── Geçmiş ───────────────────────────────────────────────────────────────
  // silent: arka plan yenilemesi (Pusher echo / focus) — skeleton gösterme,
  // listeyi yerinde güncelle. Sadece ilk yüklemede isLoading açılır.
  // period: verilirse seçili dönem değişir; verilmezse mevcut dönem kullanılır.
  loadOrders: (opts?: { silent?: boolean; period?: OrdersPeriod }) => Promise<void>;
  loadSavedCustomers: () => Promise<void>;
  // Aşağıdaki yazımlar: true = kaydedildi. false ise ekran eski haline dönmüş ve
  // hata uyarısı gösterilmiştir; çağıran yalnız true'da başarı mesajı verir.
  updateOrderStatus: (orderId: string, status: OrderStatus) => Promise<boolean>;
  updateOrderPayment: (orderId: string, payment: PaymentInfo) => Promise<boolean>;
  collectOpenAccount: (
    orderId: string,
    payment: PaymentInfo,
    amount?: number,
    note?: string,
  ) => Promise<boolean>;
  setOrderOpenAccount: (orderId: string, open: boolean) => Promise<boolean>;
  setOrderCourier: (orderId: string, courier: string | null) => Promise<boolean>;
  getOrderById: (orderId: string) => Order | undefined;
}

// ─── Başlangıç Taslak ─────────────────────────────────────────────────────────
const initialDraft: OrderDraft = {
  items: [],
  customer: {},
  payment: {},
  notes: "",
};

// ─── Sepete ekleme ──────────────────────────────────────────────────────────
function addLine(
  set: (fn: (state: OrderStore) => Partial<OrderStore>) => void,
  product: Product,
  portion?: PortionOption,
) {
  const unitPrice = orderItemUnitPrice({ product, portion });
  set((state) => {
    const items = state.draft.items;
    const idx = items.findIndex(
      (i) =>
        i.product.id === product.id &&
        i.portion?.size === portion?.size &&
        isPlainItem(i),
    );
    if (idx >= 0) {
      const line = items[idx];
      const next = [...items];
      next[idx] = {
        ...line,
        quantity: line.quantity + 1,
        totalPrice: (line.quantity + 1) * unitPrice,
      };
      return { draft: { ...state.draft, items: next } };
    }
    return {
      draft: {
        ...state.draft,
        items: [
          ...items,
          { product, portion, quantity: 1, totalPrice: unitPrice, lineId: newLineId() },
        ],
      },
    };
  });
}

// ─── Tek siparişte anında güncelleme ─────────────────────────────────────────
// Ekranı hemen değiştirir, sunucuya yazar; yazılamazsa geri alır ve uyarır.
async function writeOrder(
  orderId: string,
  patch: (o: Order) => Order,
  write: () => Promise<{ ok: boolean; error?: string }>,
): Promise<boolean> {
  const { getState, setState } = useOrderStore;
  const prev = getState().orders.find((o) => o.id === orderId);
  const next = prev && { ...patch(prev), updatedAt: new Date() };
  if (next) setState((s) => ({ orders: s.orders.map((o) => (o === prev ? next : o)) }));

  const res = await write().catch(() => ({
    ok: false,
    error: "Bağlantı koptu; tekrar denemeden önce siparişin güncel halini kontrol edin",
  }));
  if (res?.ok) return true;

  if (next) setState((s) => ({ orders: s.orders.map((o) => (o === next ? prev : o)) }));
  toast.error("Kaydedilemedi", { description: res?.error, duration: 8_000 });
  void getState().loadOrders({ silent: true });
  return false;
}

// ─── Store ────────────────────────────────────────────────────────────────────
export const useOrderStore = create<OrderStore>()((set, get) => ({
  draft: initialDraft,
  editingOrderId: null,
  editingPayment: null,
  orders: [],
  ordersPeriod: "week",
  savedCustomers: [],
  isLoading: false,
  pendingStatus: {},

  // ── Ürün ekle ────────────────────────────────────────────────────────
  // Aynı ürün+porsiyonun seçimsiz/notsuz satırı varsa adedi artar; "soğansız"
  // gibi özelleştirilmiş satırlara dokunulmaz, yoksa yeni satır açılır.
  addItem: (product) => addLine(set, product),
  addItemWithPortion: (product, portion) => addLine(set, product, portion),

  // ── Ürün çıkar ─────────────────────────────────────────────────────────
  // itemKey: orderItemKey(item) — sepet satırının kimliği (lineId)
  removeItem: (itemKey) => {
    set((state) => ({
      draft: {
        ...state.draft,
        items: state.draft.items.filter((i) => {
          const key = orderItemKey(i);
          return key !== itemKey;
        }),
      },
    }));
  },

  // ── Miktar güncelle ────────────────────────────────────────────────────
  updateQuantity: (itemKey, quantity) => {
    if (quantity <= 0) {
      get().removeItem(itemKey);
      return;
    }
    set((state) => ({
      draft: {
        ...state.draft,
        items: state.draft.items.map((i) => {
          const key = orderItemKey(i);
          if (key !== itemKey) return i;
          return { ...i, quantity, totalPrice: orderItemLineTotal({ ...i, quantity }) };
        }),
      },
    }));
  },

  // Aynı ürünün birden çok satırı olabilir: önce sade satırdan düşülür,
  // "soğansız" gibi özel istekli satır en sona kalır.
  decrementProduct: (productId) => {
    const lines = get().draft.items.filter((i) => i.product.id === productId);
    const line = lines.findLast(isPlainItem) ?? lines.at(-1);
    if (line) get().updateQuantity(orderItemKey(line), line.quantity - 1);
  },

  // ── Ürün notu güncelle ─────────────────────────────────────────────────
  updateItemNote: (itemKey, note) => {
    set((state) => ({
      draft: {
        ...state.draft,
        items: state.draft.items.map((i) => {
          const key = orderItemKey(i);
          return key === itemKey ? { ...i, note: note || undefined } : i;
        }),
      },
    }));
  },

  // ── Hızlı seçim aç/kapat ("Soğansız" vb.) ─────────────────────────────
  toggleItemOption: (itemKey, option, group) => {
    set((state) => ({
      draft: {
        ...state.draft,
        items: state.draft.items.map((i) => {
          if (orderItemKey(i) !== itemKey) return i;
          const next = { ...i, ...toggleOption(i, option, group) };
          return { ...next, totalPrice: orderItemLineTotal(next) };
        }),
      },
    }));
  },

  // ── 1 adedi ayrı satıra al ─────────────────────────────────────────────
  splitItem: (itemKey) => {
    const items = get().draft.items;
    const idx = items.findIndex((i) => orderItemKey(i) === itemKey);
    const line = items[idx];
    if (!line || line.quantity < 2) return null;
    const lineId = newLineId();
    const next: OrderItem[] = [...items];
    next[idx] = {
      ...line,
      quantity: line.quantity - 1,
      totalPrice: orderItemLineTotal({ ...line, quantity: line.quantity - 1 }),
    };
    // Ayrılan satır seçimsiz başlar — ek ücretsiz taban fiyatla
    next.splice(idx + 1, 0, {
      product: line.product,
      portion: line.portion,
      quantity: 1,
      totalPrice: orderItemUnitPrice({ product: line.product, portion: line.portion }),
      lineId,
    });
    set((state) => ({ draft: { ...state.draft, items: next } }));
    return lineId;
  },

  // ── İkram aç/kapat ─────────────────────────────────────────────────────
  toggleComplimentary: (itemKey) => {
    set((state) => ({
      draft: {
        ...state.draft,
        items: state.draft.items.map((i) => {
          if (orderItemKey(i) !== itemKey) return i;
          const next = { ...i, complimentary: i.complimentary ? undefined : true };
          return { ...next, totalPrice: orderItemLineTotal(next) };
        }),
      },
    }));
  },

  // ── Kayıtlı adres güncellensin mi (yeni adres yerine) ─────────────────
  setUpdateSavedAddress: (value) => {
    set((state) => ({ draft: { ...state.draft, updateSavedAddress: value } }));
  },

  // ── Müşteri bilgisi set et ─────────────────────────────────────────────
  setCustomer: (customer) => {
    set((state) => ({
      draft: {
        ...state.draft,
        customer: { ...state.draft.customer, ...customer },
      },
    }));
  },

  // ── Ödeme bilgisi set et ───────────────────────────────────────────────
  setPayment: (payment) => {
    set((state) => ({
      draft: {
        ...state.draft,
        payment: { ...state.draft.payment, ...payment },
      },
    }));
  },

  // ── Notları set et ─────────────────────────────────────────────────────
  setNotes: (notes) => {
    set((state) => ({ draft: { ...state.draft, notes } }));
  },

  // ── İndirim set et ─────────────────────────────────────────────────────
  setDiscount: (discount) => {
    set((state) => ({
      draft: { ...state.draft, discount: discount ?? undefined },
    }));
  },

  // ── Hesaplamalar ───────────────────────────────────────────────────────
  getSubtotal: () => {
    return get().draft.items.reduce((sum, i) => sum + i.totalPrice, 0);
  },

  getDeliveryFee: () => {
    return 0;
  },

  getTotal: () => {
    const subtotal = get().getSubtotal();
    return subtotal - calcDiscountAmount(subtotal, get().draft.discount) + get().getDeliveryFee();
  },

  // ── Siparişi tamamla ───────────────────────────────────────────────────
  completeOrder: async () => {
    const { draft, editingOrderId } = get();

    // Defansif: edit modunda completeOrder asla çağrılmamalı. Yanlış wire
    // edildiyse DB'ye yeni kayıt yazıp duplicate üretirdi — sessizce dur.
    if (editingOrderId) {
      console.warn(
        "[orderStore] completeOrder edit modunda çağrıldı; saveEdit kullanılmalı",
      );
      return null;
    }

    if (
      draft.items.length === 0 ||
      !draft.customer.phone ||
      !draft.customer.address ||
      !draft.payment.method
    ) {
      return null;
    }

    let order = buildOrderFromDraft(draft);

    // DB'ye kaydet. Önceki deneme yarım kaldıysa aynı sipariş kimliğiyle.
    const sent = JSON.stringify(draft);
    const replaceExisting =
      !!unsavedOrder && (unsavedOrder.changed || unsavedOrder.sent !== sent);
    if (unsavedOrder) {
      order = { ...order, id: unsavedOrder.id, orderNumber: unsavedOrder.orderNumber };
    }
    const save: UnsavedOrder = {
      id: order.id,
      orderNumber: order.orderNumber,
      sent: unsavedOrder?.sent ?? sent,
      changed: replaceExisting,
    };
    unsavedOrder = save;
    sendingId = order.id;

    type CreateResult = PostResult & { geo?: CustomerInfo["geo"] };
    const body = { order, updateSavedAddress: draft.updateSavedAddress, replaceExisting };
    const result: CreateResult = await postWithRetry<CreateResult>("/api/orders/create", body);
    // Beklerken form başka siparişe geçtiyse onun durumuna dokunma.
    const inForm = unsavedOrder === save;
    if (inForm) sendingId = null;
    if (!result.ok) {
      const message = result.error ?? "Sipariş kaydedilemedi";
      throw inForm ? new Error(message) : new DetachedSaveError(message, draft, save);
    }
    if (inForm) {
      unsavedOrder = null;
      savedId = order.id;
    }
    // Kayıtlı adres pini varsa sipariş ilk anda pinli görünsün
    if (result.geo && !order.customer.geo) {
      order = { ...order, customer: { ...order.customer, geo: result.geo } };
    }

    // Optimistic UI güncellemesi (DB başarılı olduktan sonra)
    set((state) => ({ orders: [order, ...state.orders] }));

    // Müşteri adresi sunucuda (createOrder) kaydedildi — yerel listeyi tazele
    // ki bir sonraki siparişte yeni adres önerilerde görünsün.
    void get().loadSavedCustomers().catch(() => {});

    return order;
  },

  // ── Taslağı sıfırla ────────────────────────────────────────────────────
  resetDraft: () => {
    clearSaveState();
    set({ draft: initialDraft, editingOrderId: null, editingPayment: null });
  },

  // ── Düzenleme için mevcut siparişi draft'a yükle ───────────────────────
  loadOrderForEdit: (order) => {
    clearSaveState();
    set({
      editingOrderId: order.id,
      editingPayment: order.payment,
      draft: {
        items: order.items.map((i) => (i.lineId ? i : { ...i, lineId: newLineId() })),
        customer: order.customer,
        payment: order.payment,
        notes: order.notes ?? "",
        discount: order.discount
          ? { type: order.discount.type, value: order.discount.value }
          : undefined,
      },
    });
  },

  // ── Düzenleme modunda kaydet ───────────────────────────────────────────
  saveEdit: async () => {
    const { draft, editingOrderId, editingPayment } = get();
    if (!editingOrderId) {
      return { ok: false, error: "Düzenleme modunda değil" };
    }
    if (
      draft.items.length === 0 ||
      !draft.customer.phone ||
      !draft.customer.address
    ) {
      return { ok: false, error: "Telefon, adres ve en az bir ürün gerekli" };
    }

    const paymentChanged = !samePayment(draft.payment, editingPayment);

    const result = await postWithRetry<PostResult>("/api/orders/edit", {
      id: editingOrderId,
      items: draft.items,
      customer: draft.customer,
      notes: draft.notes,
      discount: draft.discount ?? null,
      payment: paymentChanged ? draft.payment : undefined,
      updateSavedAddress: draft.updateSavedAddress,
    });
    if (!result.ok) return { ok: false, error: result.error };

    // Optimistic: lokal listede de güncelle
    const subtotal = calcSubtotal(draft.items);
    const discount = resolveDiscount(subtotal, draft.discount);
    set((state) => ({
      orders: state.orders.map((o) =>
        o.id === editingOrderId
          ? {
              ...o,
              items: draft.items,
              customer: draft.customer as CustomerInfo,
              notes: draft.notes,
              ...(paymentChanged && draft.payment.method
                ? { payment: { ...o.payment, ...draft.payment } as PaymentInfo }
                : {}),
              subtotal,
              discount,
              total: subtotal - (discount?.amount ?? 0) + (o.deliveryFee ?? 0),
              updatedAt: new Date(),
            }
          : o,
      ),
    }));

    return { ok: true, id: editingOrderId };
  },

  // ── DB'den siparişleri yükle ───────────────────────────────────────────
  loadOrders: async (opts) => {
    // Dönem değiştiyse kaydet; sessiz yenilemeler mevcut dönemi kullanır.
    if (opts?.period && opts.period !== get().ordersPeriod) {
      set({ ordersPeriod: opts.period });
    }
    // Sessiz (arka plan) yenilemede skeleton'a geçme — liste yerinde güncellenir.
    if (!opts?.silent) set({ isLoading: true });
    if (loadInflight) {
      loadRerunQueued = true;
      return loadInflight;
    }
    loadInflight = (async () => {
      try {
        do {
          loadRerunQueued = false;
          // Hata olursa döngüden çık; tekrar denemeyi zamanlayıcı yapar.
          if (!(await loadOnce())) break;
        } while (loadRerunQueued);
      } finally {
        loadInflight = null;
        loadRerunQueued = false;
        set({ isLoading: false });
      }
    })();
    return loadInflight;

    async function loadOnce(): Promise<boolean> {
    // Dönem, bekleyen bir "tekrar" sırasında değişmiş olabilir — güncelini oku.
    const period = get().ordersPeriod;
    try {
      const fresh = await getOrders(period);
      set((state) => {
        const pending = state.pendingStatus;
        // Teyit bekleyen yoksa düz değiştir (sık yol).
        if (Object.keys(pending).length === 0) return { orders: fresh };

        // Teyit bekleyen statüleri koru. DB artık aynı statüyü döndürdüyse
        // değişiklik teyitlenmiştir → pending'den düşür. Henüz yetişmediyse
        // optimistic statüyü uygulamaya devam et (yarış durumunda ezilmesin).
        const nextPending: Record<string, OrderStatus> = {};
        const orders = fresh.map((o) => {
          const want = pending[o.id];
          if (want === undefined) return o;
          if (o.status === want) return o; // teyitli — pending'e taşımıyoruz
          // Sunucu, bizim optimistic değerimizden FARKLI bir TERMINAL statüye
          // geçtiyse (delivered/cancelled — örn. kuryenin "teslim et"i) başka
          // bir aktör siparişi kapatmış demektir. Bunu asla geri almayız; aksi
          // halde optimistic değer sonsuza dek takılıp DB'yi ezerdi (admin
          // ekranında teslim edilen sipariş "Yolda" kalırdı). Sunucuya güven.
          if (o.status === "delivered" || o.status === "cancelled") return o;
          nextPending[o.id] = want; // henüz yetişmedi — koru
          return { ...o, status: want };
        });
        return { orders, pendingStatus: nextPending };
      });
      if (loadFailures > 0) toast.dismiss(LOAD_ERROR_TOAST_ID);
      loadFailures = 0;
      clearLoadRetry();
      return true;
    } catch (err) {
      // Hata yukarı fırlatılmaz: çağıranlar (focus, polling, işlem sonrası
      // yenileme) yakalamıyor; mevcut liste ekranda kalır.
      console.error("[orders] yükleme başarısız:", err);
      // Yeni sürüm yayınlandıysa açık kalan eski sayfa artık var olmayan
      // server action'ı çağırır → 404 + "unexpected response". Tekrar denemek
      // düzeltmez; sayfayı bir kez yenile (döngüye girmesin diye 60 sn kilit).
      if (reloadIfStaleDeploy(err)) return false;
      const delay =
        LOAD_RETRY_DELAYS_MS[Math.min(loadFailures, LOAD_RETRY_DELAYS_MS.length - 1)];
      loadFailures += 1;
      // Tek seferlik hatalar (Vercel'de soğuk başlangıç/zaman aşımı, sekme
      // uykudan uyanırken ilk istek) 2 sn sonraki denemede kendiliğinden
      // düzelir; uyarı ancak art arda ikinci hatada gösterilir.
      if (loadFailures >= LOAD_TOAST_AFTER_FAILURES) {
        toast.error("Siparişler yüklenemedi", {
          id: LOAD_ERROR_TOAST_ID,
          description: "Bağlantı sorunu olabilir, otomatik olarak tekrar deneniyor…",
          duration: Infinity,
        });
      }
      clearLoadRetry();
      loadRetryTimer = setTimeout(() => {
        loadRetryTimer = null;
        void get().loadOrders({ silent: true });
      }, delay);
      return false;
    }
    }
  },

  // ── DB'den kayıtlı müşterileri yükle ──────────────────────────────────
  loadSavedCustomers: async () => {
    const customers = await getSavedCustomers();
    set({ savedCustomers: customers });
  },

  // ── Sipariş durumu güncelle ──────────────────────────────────────────
  updateOrderStatus: async (orderId, status) => {
    // "Teyit bekliyor" işareti: araya giren liste yenilemesi ekranı ezmesin.
    set((state) => ({ pendingStatus: { ...state.pendingStatus, [orderId]: status } }));
    return writeOrder(
      orderId,
      (o) => ({ ...o, status }),
      async () => {
        try {
          const res = await dbUpdateStatus(orderId, status);
          if (!res.ok) dropPending();
          return res;
        } catch (e) {
          dropPending();
          throw e;
        }
      },
    );

    // İşaret kalkmazsa yazılamayan durum ekranda kalıcı görünürdü.
    function dropPending() {
      set((state) => {
        if (state.pendingStatus[orderId] !== status) return {};
        const next = { ...state.pendingStatus };
        delete next[orderId];
        return { pendingStatus: next };
      });
    }
  },

  // ── Sipariş ödeme güncelle ──────────────────────────────────────────
  updateOrderPayment: (orderId, payment) =>
    writeOrder(orderId, (o) => ({ ...o, payment }), () => dbUpdatePayment(orderId, payment)),

  // ── Açık hesabı tahsil et (kısmi olabilir) ─────────────────────────────
  // Tahsilat payments'a eklenir; toplam tutara ulaşınca "paid", aksi halde
  // "open" kalır (kalan = alacak).
  collectOpenAccount: (orderId, payment, amount, note) =>
    writeOrder(
      orderId,
      (o) => {
        const already = o.paidAmount ?? 0;
        const remaining = Math.max(0, o.total - already);
        const pay = amount == null ? remaining : Math.min(Math.max(0, amount), remaining);
        const newPaid = already + pay;
        const fullyPaid = newPaid >= o.total - 0.001;
        return {
          ...o,
          payments: [
            ...(o.payments ?? []),
            {
              amount: pay,
              method: payment.method,
              mealCardBrand: payment.mealCardBrand,
              at: new Date(),
              note: note?.trim() || undefined,
            },
          ],
          paidAmount: newPaid,
          ...(fullyPaid ? { payment, paymentStatus: "paid" as const, paidAt: new Date() } : {}),
        };
      },
      () => dbCollectOpenAccount(orderId, payment, amount, note),
    ),

  // ── Açık hesaba al / çıkar ─────────────────────────────────────────────
  setOrderOpenAccount: (orderId, open) => {
    const next = open ? "open" : "paid";
    return writeOrder(
      orderId,
      (o) => ({ ...o, paymentStatus: next, paidAt: open ? undefined : new Date() }),
      () => dbSetPaymentStatus(orderId, next),
    );
  },

  // ── Kurye ata / değiştir / kaldır (admin) ──────────────────────────────
  setOrderCourier: (orderId, courier) =>
    writeOrder(
      orderId,
      (o) => ({ ...o, courier: courier ?? undefined }),
      () => dbSetOrderCourier(orderId, courier),
    ),

  // ── ID ile sipariş getir ───────────────────────────────────────────────
  getOrderById: (orderId) => {
    return get().orders.find((o) => o.id === orderId);
  },
}));

// ─── Türetilmiş Selector'lar (bileşenlerde doğrudan kullanın) ─────────────────
// Tek doğruluk kaynağı — UI'da reduce/validation tekrarlamayın.
type DraftState = { draft: OrderDraft; editingOrderId: string | null };

export const selectSubtotal = (s: DraftState) =>
  s.draft.items.reduce((sum, i) => sum + i.totalPrice, 0);

export const selectDiscountAmount = (s: DraftState) =>
  calcDiscountAmount(selectSubtotal(s), s.draft.discount);

export const selectTotal = (s: DraftState) => selectSubtotal(s) - selectDiscountAmount(s);

export const selectTotalItems = (s: DraftState) =>
  s.draft.items.reduce((sum, i) => sum + i.quantity, 0);

export const selectCanComplete = (s: DraftState) => {
  const { draft, editingOrderId } = s;
  const baseValid =
    draft.items.length > 0 &&
    Boolean(draft.customer.phone) &&
    Boolean(draft.customer.address);
  if (!baseValid) return false;
  // Düzenleme modunda ödeme yöntemi zorunlu değil — mevcut siparişin payment'ı korunur.
  if (editingOrderId) return true;
  return Boolean(draft.payment.method);
};
