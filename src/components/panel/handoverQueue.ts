"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { CourierCashOrder, CourierCashRow, CourierCashState } from "@/actions/courierCash";
import { formatCurrencyShort } from "@/lib/utils";
import { handOverCash } from "./orderActions";

// "Aldım" kuyruğu — para teslim alırken ekran beklemesin. Basılan sipariş
// listeden hemen düşer, kayıt arkada yapılır. Kayıt sürerken basılanlar birikir
// ve kurye başına tek kayıtta gider. Kaydedilemeyen sipariş listeye geri döner.
// Durum modül düzeyinde: başka sayfaya geçilse de kuyruk boşalana dek sürer.

interface Job {
  courier: string;
  order: CourierCashOrder;
}

interface QueueState {
  hidden: ReadonlySet<string>; // listeden düşülenler (kaydı süren + yenilenmeyi bekleyen)
  saving: number; // henüz kaydedilmemiş sipariş sayısı
}

const IDLE: QueueState = { hidden: new Set(), saving: 0 };
const keyOf = (o: CourierCashOrder) => `${o.source}:${o.ref}`;

let state = IDLE;
let waiting: Job[] = [];
let running = false;
let refresh: () => unknown = () => {};
const listeners = new Set<() => void>();

const getState = () => state;
const getServerState = () => IDLE;

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

function update(next: QueueState) {
  state = next;
  listeners.forEach((cb) => cb());
}

function unhide(orders: CourierCashOrder[]) {
  const hidden = new Set(state.hidden);
  orders.forEach((o) => hidden.delete(keyOf(o)));
  update({ ...state, hidden });
}

// Kayıt bitmeden sekme kapatılırsa tarayıcı sorsun — bekleyenler kaybolmasın.
const warnUnload = (e: BeforeUnloadEvent) => e.preventDefault();

async function save(courier: string, orders: CourierCashOrder[]) {
  let error: string | null = null;
  try {
    const res = await handOverCash(courier, orders);
    if (!res.ok) error = res.error ?? "Kaydedilemedi";
  } catch {
    error = "Bağlantı hatası, kaydedilemedi";
  }
  update({ ...state, saving: state.saving - orders.length });

  if (error) {
    unhide(orders);
    const numbers = orders.map((o) => `#${o.orderNumber.slice(-5)}`).join(", ");
    toast.error(`${courier || "Kuryesiz"} — ${numbers}: ${error}`, { duration: 10_000 });
    void refresh();
    return;
  }
  const sum = orders.reduce((s, o) => s + o.amount, 0);
  toast.success(`${courier || "Kuryesiz"} — ${formatCurrencyShort(sum)} onaylandı`);
  // Elimizdeki liste kayıttan eski; yenisi gelmeden açılırsa satır geri görünür.
  void Promise.resolve(refresh()).finally(() => unhide(orders));
}

async function run() {
  if (running) return;
  running = true;
  window.addEventListener("beforeunload", warnUnload);
  try {
    while (waiting.length > 0) {
      const { courier } = waiting[0];
      const batch = waiting.filter((j) => j.courier === courier).map((j) => j.order);
      waiting = waiting.filter((j) => j.courier !== courier);
      await save(courier, batch);
    }
  } finally {
    running = false;
    window.removeEventListener("beforeunload", warnUnload);
  }
}

export function takeCash(courier: string, orders: CourierCashOrder[]) {
  const fresh = orders.filter((o) => !state.hidden.has(keyOf(o))); // çift tıklama
  if (fresh.length === 0) return;
  waiting.push(...fresh.map((order) => ({ courier, order })));
  update({
    hidden: new Set([...state.hidden, ...fresh.map(keyOf)]),
    saving: state.saving + fresh.length,
  });
  void run();
}

// Alınan siparişler düşülmüş para durumu — satır ve toplamlar birlikte azalır.
function withoutHidden(cash: CourierCashState, hidden: ReadonlySet<string>): CourierCashState {
  const rows = cash.rows.flatMap((r): CourierCashRow[] => {
    const orders = r.orders.filter((o) => !hidden.has(keyOf(o)));
    if (orders.length === r.orders.length) return [r];
    if (orders.length === 0) return [];
    return [
      {
        courier: r.courier,
        cash: orders.reduce((s, o) => s + o.cash, 0),
        card: orders.reduce((s, o) => s + o.card, 0),
        iban: orders.reduce((s, o) => s + (o.iban ?? 0), 0),
        mealCard: orders.reduce((s, o) => s + (o.mealCard ?? 0), 0),
        orderCount: orders.length,
        oldestAt: orders.reduce((m, o) => (o.deliveredAt < m ? o.deliveredAt : m), orders[0].deliveredAt),
        orders,
      },
    ];
  });
  return {
    ...cash,
    rows,
    totalCash: rows.reduce((s, r) => s + r.cash, 0),
    totalCard: rows.reduce((s, r) => s + r.card, 0),
    totalIban: rows.reduce((s, r) => s + r.iban, 0),
    totalMealCard: rows.reduce((s, r) => s + r.mealCard, 0),
  };
}

export function useHandoverQueue(cash: CourierCashState | null, onChanged: () => unknown) {
  const { hidden, saving } = useSyncExternalStore(subscribe, getState, getServerState);
  useEffect(() => {
    refresh = onChanged;
  }, [onChanged]);
  const shown = useMemo(() => (cash && hidden.size > 0 ? withoutHidden(cash, hidden) : cash), [cash, hidden]);
  return { cash: shown, saving };
}
