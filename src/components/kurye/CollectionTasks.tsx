"use client";

// Kurye ekranı: sipariş OLMAYAN tahsilat görevleri. Panel "Kuryeyle tahsil et"
// dediğinde üstte ince mor satır ve haritada ₺ etiketi belirir; dokununca görev kartı açılır. Kurye
// "Yola çıktım" → kapıda "Tahsil edildi" (yöntem + tutar) ya da tek dokunuşla
// "Alınamadı". Her adım zamanıyla panelde kayıt olarak görünür.

import { useState } from "react";
import {
  Banknote,
  ChevronDown,
  ChevronRight,
  CreditCard,
  HandCoins,
  Landmark,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  WalletCards,
  X,
} from "lucide-react";
import { cn, formatCurrency, toLocalPhone } from "@/lib/utils";
import {
  completeCollectionTask,
  failCollectionTask,
  releaseCollectionTask,
  startCollectionTask,
} from "@/actions/collectionTasks";
import type { CollectionTaskView, MealCardBrand, PaymentMethod } from "@/types";

const METHODS: { value: PaymentMethod; label: string; icon: React.ElementType }[] = [
  { value: "cash", label: "Nakit", icon: Banknote },
  { value: "card", label: "Kart", icon: CreditCard },
  { value: "iban", label: "IBAN", icon: Landmark },
  { value: "meal_card", label: "Yemek K.", icon: WalletCards },
];

const BRANDS: { value: MealCardBrand; label: string }[] = [
  { value: "multinet", label: "Multinet" },
  { value: "setcard", label: "Setcard" },
  { value: "pluxee", label: "Pluxee" },
  { value: "edenred", label: "Edenred" },
  { value: "tokenflex", label: "Tokenflex" },
  { value: "metropol", label: "Metropol" },
];

const parseAmount = (v: string) => Number(v.replace(/\s/g, "").replace(",", "."));

// Güncel kalan borç (canlı hesap yoksa gönderildiği andaki tutar).
export const dueOf = (t: CollectionTaskView): number => t.due ?? t.expectedAmount;

function addressOf(t: CollectionTaskView): string {
  return [t.customer.address, t.customer.addressDetail, t.customer.district].filter(Boolean).join(", ");
}

function mapsUrl(t: CollectionTaskView): string {
  const g = t.customer.geo;
  if (g) {
    const label = [t.customer.name, t.customer.address].filter(Boolean).join(" · ").replace(/[()]/g, " ");
    return `https://www.google.com/maps?q=${g.lat},${g.lng}(${encodeURIComponent(label)})`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressOf(t))}`;
}

function sinceLabel(iso: string, now: number): string {
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (m < 1) return "az önce";
  if (m < 60) return `${m} dk`;
  return `${Math.floor(m / 60)} sa ${m % 60} dk`;
}

// Kuryenin görebileceği görevler: tek kurye modunda hepsi; çoklu modda
// bekleyenler + kendi yola çıktıkları (başkasındaki görünmez).
export function visibleCollectionTasks(
  tasks: CollectionTaskView[],
  courier: string | null,
  multiCourier: boolean,
): CollectionTaskView[] {
  if (!multiCourier) return tasks;
  return tasks.filter((t) => t.status === "pending" || t.courier === courier);
}

// Tek ince satır: kaç yerden ne kadar alınacak. Kapalı gelir — siparişlerin
// önüne geçmez; dokununca liste açılır, müşteriye dokununca görev kartı gelir.
// Kurye tahsilata çıktıysa satır o müşteriyi gösterir.
export function CollectionTaskStrip({
  tasks,
  courier,
  onOpen,
}: {
  tasks: CollectionTaskView[];
  courier: string | null;
  onOpen: (t: CollectionTaskView) => void;
}) {
  const [open, setOpen] = useState(false);
  if (tasks.length === 0) return null;
  const going = tasks.find((t) => t.status === "on-the-way" && t.courier === courier);
  const total = going ? dueOf(going) : tasks.reduce((s, t) => s + dueOf(t), 0);
  return (
    <section className="shrink-0 border-b border-violet-200 bg-violet-50">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mx-auto flex min-h-11 w-full max-w-md items-center gap-2.5 px-4 text-left text-sm text-violet-900 transition active:bg-violet-100"
      >
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet-600 text-xs font-extrabold text-white">
          ₺
        </span>
        <span className="min-w-0 flex-1 truncate font-semibold">
          {going ? `Tahsilattasın · ${going.customer.name}` : `Ödeme alınacak · ${tasks.length} yer`}
        </span>
        <span className="shrink-0 font-extrabold tabular-nums">{formatCurrency(total)}</span>
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-violet-600 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto border-t border-violet-200 bg-white">
          {tasks.map((t) => (
            <li key={t.id}>
              <button
                onClick={() => onOpen(t)}
                className="mx-auto flex w-full max-w-md items-center gap-3 px-4 py-2.5 text-left transition active:bg-slate-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-slate-900">{t.customer.name}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {t.status === "on-the-way" && (
                      <b className="text-violet-700">
                        {t.courier === courier ? "Yoldasın" : `${t.courier ?? "Kurye"} yolda`} ·{" "}
                      </b>
                    )}
                    {addressOf(t) || "Adres yok"}
                  </span>
                </span>
                <span className="shrink-0 text-base font-extrabold text-violet-800 tabular-nums">
                  {formatCurrency(dueOf(t))}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type Mode = "view" | "collect";

export function CollectionTaskSheet({
  task,
  courier,
  onClose,
  onDone,
}: {
  task: CollectionTaskView | null;
  courier: string | null;
  onClose: () => void;
  // close=false: sheet açık kalır (örn. "Yola çıktım" sonrası kapıda devam).
  onDone: (message: string, close: boolean) => void;
}) {
  const [mode, setMode] = useState<Mode>("view");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [brand, setBrand] = useState<MealCardBrand>("multinet");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openedFor, setOpenedFor] = useState<string | null>(null);

  // Başka göreve geçince formu sıfırla (render sırasında, effect'siz).
  if (task && openedFor !== task.id) {
    setOpenedFor(task.id);
    setMode("view");
    setMethod("cash");
    setAmount("");
    setNote("");
    setError(null);
  }
  if (!task) return null;

  const due = dueOf(task);
  const me = courier?.trim() ?? "";
  const takenByOther = task.status === "on-the-way" && !!task.courier && task.courier !== me;
  const now = Date.now();

  const run = async (
    fn: () => Promise<{ ok: boolean; error?: string }>,
    done: string,
    close = true,
  ) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (!res.ok) {
        setError(res.error ?? "Kaydedilemedi");
        return;
      }
      onDone(done, close);
    } catch {
      setError("Bağlantı hatası, tekrar dene");
    } finally {
      setBusy(false);
    }
  };

  const typed = amount.trim() ? parseAmount(amount) : due;
  const amountValid = Number.isFinite(typed) && typed > 0 && typed <= due + 0.001;

  const collect = () =>
    run(
      () =>
        completeCollectionTask({
          id: task.id,
          courier: me,
          method,
          mealCardBrand: method === "meal_card" ? brand : undefined,
          amount: typed,
          note,
        }),
      typed < due - 0.001
        ? `${formatCurrency(typed)} tahsil edildi · kalan ${formatCurrency(due - typed)}`
        : `${formatCurrency(typed)} tahsil edildi`,
    );

  return (
    // Haritanın (z-1000) da üstünde: ₺ etiketine dokununca kart orada açılır.
    <div className="fixed inset-0 z-1100 flex items-end justify-center bg-slate-900/60" onClick={onClose}>
      <div
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Başlık */}
        <div className="flex items-start gap-3 border-b border-slate-100 px-4 pb-3 pt-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-violet-100 text-violet-700">
            <HandCoins className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-wide text-violet-600">
              Sadece tahsilat · paket yok
            </p>
            <p className="truncate text-lg font-bold text-slate-900">{task.customer.name}</p>
            <p className="text-xs text-slate-500">
              Gönderildi {sinceLabel(task.createdAt, now)} önce
              {task.startedAt && ` · yola çıkış ${sinceLabel(task.startedAt, now)} önce`}
            </p>
          </div>
          <button onClick={onClose} aria-label="Kapat" className="rounded-full p-2 text-slate-400 active:scale-90">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3 px-4 py-3">
          {/* Tutar */}
          <div className="rounded-2xl bg-violet-50 px-4 py-3 text-center ring-1 ring-violet-200">
            <p className="text-xs font-semibold text-violet-700">Alınacak tutar</p>
            <p className="text-3xl font-black tabular-nums text-violet-900">{formatCurrency(due)}</p>
            {task.dueOrders && task.dueOrders.length > 0 && (
              <p className="mt-0.5 text-[11px] text-violet-600">{task.dueOrders.length} açık hesap</p>
            )}
          </div>

          {/* Adres + iletişim */}
          <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
            <p className="flex items-start gap-2 text-sm font-medium text-slate-800">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <span>{addressOf(task) || "Adres yok"}</span>
            </p>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <a
                href={`tel:${toLocalPhone(task.customer.phone)}`}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2.5 text-sm font-bold text-white active:scale-95"
              >
                <Phone className="h-4 w-4" /> Ara
              </a>
              <a
                href={mapsUrl(task)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white active:scale-95"
              >
                <Navigation className="h-4 w-4" /> Git
              </a>
            </div>
          </div>

          {task.note && (
            <p className="rounded-2xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
              <b>Not:</b> {task.note}
            </p>
          )}

          {/* Borç dökümü */}
          {task.dueOrders && task.dueOrders.length > 0 && (
            <details className="rounded-2xl bg-white ring-1 ring-slate-200">
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-slate-700">
                Borç dökümü
              </summary>
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {task.dueOrders.map((o) => (
                  <li key={o.id} className="flex items-center justify-between px-3 py-2 text-sm">
                    <span className="text-slate-600">
                      #{o.orderNumber}{" "}
                      <span className="text-xs text-slate-400">
                        {new Date(o.createdAt).toLocaleDateString("tr-TR", { day: "numeric", month: "short" })}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums">{formatCurrency(o.total)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {error && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">{error}</p>
          )}

          {takenByOther ? (
            <p className="rounded-xl bg-slate-100 px-3 py-3 text-center text-sm font-semibold text-slate-600">
              Bu tahsilat {task.courier} üzerinde.
            </p>
          ) : mode === "view" ? (
            <div className="space-y-2 pb-2">
              {task.status === "pending" ? (
                <button
                  disabled={busy || !me}
                  onClick={() => run(() => startCollectionTask(task.id, me), "Yola çıktın — süre başladı", false)}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 py-3.5 text-base font-bold text-white active:scale-[0.98] disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Yola Çıktım
                </button>
              ) : null}
              <div className="grid grid-cols-2 gap-2">
                <button
                  disabled={busy || !me}
                  onClick={() =>
                    void run(
                      () => failCollectionTask({ id: task.id, courier: me }),
                      "Tahsilat alınamadı olarak kaydedildi",
                    )
                  }
                  className="rounded-2xl bg-rose-50 py-3.5 text-sm font-bold text-rose-700 ring-1 ring-rose-200 active:scale-[0.98] disabled:opacity-50"
                >
                  Alınamadı
                </button>
                <button
                  disabled={busy}
                  onClick={() => setMode("collect")}
                  className="rounded-2xl bg-emerald-600 py-3.5 text-sm font-bold text-white active:scale-[0.98]"
                >
                  Tahsil Edildi
                </button>
              </div>
              {task.status === "on-the-way" && (
                <button
                  disabled={busy}
                  onClick={() => run(() => releaseCollectionTask(task.id, me), "Tahsilat bırakıldı")}
                  className="w-full py-2 text-xs font-semibold text-slate-400"
                >
                  Vazgeç (başka kurye alsın)
                </button>
              )}
            </div>
          ) : mode === "collect" ? (
            <div className="space-y-3 pb-2">
              <div className="grid grid-cols-4 gap-1.5">
                {METHODS.map((m) => (
                  <button
                    key={m.value}
                    onClick={() => setMethod(m.value)}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-xl py-2.5 text-xs font-bold ring-1 transition",
                      method === m.value
                        ? "bg-emerald-600 text-white ring-emerald-600"
                        : "bg-white text-slate-600 ring-slate-200",
                    )}
                  >
                    <m.icon className="h-4 w-4" />
                    {m.label}
                  </button>
                ))}
              </div>
              {method === "meal_card" && (
                <div className="flex flex-wrap gap-1.5">
                  {BRANDS.map((b) => (
                    <button
                      key={b.value}
                      onClick={() => setBrand(b.value)}
                      className={cn(
                        "rounded-full px-3 py-1 text-xs font-semibold ring-1",
                        brand === b.value ? "bg-orange-500 text-white ring-orange-500" : "bg-white text-slate-600 ring-slate-200",
                      )}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              )}
              <label className="block">
                <span className="text-xs font-semibold text-slate-500">Alınan tutar (boşsa tamamı)</span>
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder={String(due)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-lg font-bold tabular-nums outline-none focus:border-emerald-500"
                />
              </label>
              {!amountValid && amount.trim() && (
                <p className="text-xs font-medium text-rose-600">Tutar 0 ile {formatCurrency(due)} arasında olmalı.</p>
              )}
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Not (isteğe bağlı)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
              />
              <div className="grid grid-cols-3 gap-2">
                <button
                  onClick={() => setMode("view")}
                  className="rounded-2xl bg-slate-100 py-3 text-sm font-bold text-slate-600"
                >
                  Geri
                </button>
                <button
                  disabled={busy || !amountValid || !me}
                  onClick={() => void collect()}
                  className="col-span-2 flex items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3 text-sm font-bold text-white disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  {formatCurrency(amountValid ? typed : due)} Aldım
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
