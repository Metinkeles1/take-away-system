"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, PhoneIncoming, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn, formatPhone, phoneKey } from "@/lib/utils";
import { getPusherClient } from "@/lib/pusher/client";
import { getActiveCalls, markCallHandled } from "@/lib/arama/actions";
import {
  ARAMA_CHANNEL,
  ARAMA_EVENT,
  CARD_WINDOW_MS,
  SETTINGS_EVENT,
  type IncomingCall,
} from "@/lib/arama/types";
import { CallerDetails, calledAgo } from "./CallerDetails";
import { ParkedOrdersBar } from "./ParkedOrdersBar";
import {
  fillDraft,
  isFormSaving,
  parkCurrent,
  restoreParked,
  saveForRescue,
  setPendingWork,
  startNewOrder,
  toFill,
  useFormState,
  type FormState,
  type ParkedOrder,
} from "./fillOrder";
import { createLocalList } from "./localList";

const NEW_ORDER = "/orders/new";
// Dışarıya açık sayfa: müşteri numarası burada görünmemeli.
const PUBLIC_PAGE = "/gizlilik";
const MAX_CARDS = 3;

// Sipariş girilirken gelen aramalar: 10 dakika geçse de kapatılana kadar durur.
const queuedCalls = createLocalList<string>("arama:sira");

const title = (c: IncomingCall) =>
  c.caller.address || c.caller.name || formatPhone(phoneKey(c.phone));

export default function IncomingCallCards() {
  const pathname = usePathname();
  if (pathname.startsWith(PUBLIC_PAGE)) return null;
  return <Cards pathname={pathname} />;
}

function Cards({ pathname }: { pathname: string }) {
  const router = useRouter();
  const form = useFormState();
  const queued = queuedCalls.use();
  const [enabled, setEnabled] = useState(false);
  const [calls, setCalls] = useState<IncomingCall[]>([]);
  const [now, setNow] = useState(0);
  // Kapatılan kart, sunucu cevabı gelmeden yapılan yenilemede geri çıkmasın.
  const closed = useRef(new Set<string>());

  const load = useCallback(() => {
    const asked = queuedCalls.get();
    void getActiveCalls(asked)
      .then((r) => {
        setEnabled(r.enabled);
        setCalls(r.calls.filter((c) => !closed.current.has(c.id)));
        setNow(Date.now());
        // Başka ekrandan kapatılan arama sıradan da düşsün.
        const gone = asked.filter((id) => !r.calls.some((c) => c.id === id));
        if (r.enabled && gone.length > 0) {
          queuedCalls.set(queuedCalls.get().filter((id) => !gone.includes(id)));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    window.addEventListener(SETTINGS_EVENT, load);
    return () => {
      window.removeEventListener("focus", load);
      window.removeEventListener(SETTINGS_EVENT, load);
    };
  }, [load]);

  // Özellik kapalıyken kanal dinlenmez, sorgu atılmaz.
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener("pagehide", saveForRescue);
    const stopRescue = () => window.removeEventListener("pagehide", saveForRescue);
    const pusher = getPusherClient();
    if (!pusher) {
      const poll = setInterval(() => !document.hidden && load(), 10_000);
      return () => {
        clearInterval(poll);
        stopRescue();
      };
    }
    const channel = pusher.subscribe(ARAMA_CHANNEL);
    channel.bind(ARAMA_EVENT, load);
    pusher.connection.bind("connected", load); // kopukken gelen arama kaçmasın
    return () => {
      channel.unbind(ARAMA_EVENT, load);
      pusher.connection.unbind("connected", load);
      pusher.unsubscribe(ARAMA_CHANNEL);
      stopRescue();
    };
  }, [enabled, load]);

  useEffect(() => {
    if (calls.length === 0) return;
    const tick = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(tick);
  }, [calls.length]);

  const live = enabled
    ? calls.filter((c) => queued.includes(c.id) || now - Date.parse(c.at) < CARD_WINDOW_MS)
    : [];
  // Numarası zaten formda olan müşteri için kart gerekmez.
  const visible = live.filter((c) => phoneKey(c.phone) !== form.phone);
  const inForm = live.find((c) => phoneKey(c.phone) === form.phone)?.id;
  const waitingIds = form.busy ? visible.map((c) => c.id).join(",") : "";

  useEffect(() => {
    if (!inForm || closed.current.has(inForm)) return;
    closed.current.add(inForm);
    void markCallHandled(inForm).catch(() => {});
  }, [inForm]);

  useEffect(() => {
    const fresh = waitingIds.split(",").filter((id) => id && !queuedCalls.get().includes(id));
    if (fresh.length > 0) queuedCalls.set([...queuedCalls.get(), ...fresh]);
  }, [waitingIds]);

  const close = (call: IncomingCall) => {
    closed.current.add(call.id);
    setCalls((list) => list.filter((c) => c.id !== call.id));
    queuedCalls.set(queuedCalls.get().filter((id) => id !== call.id));
    void markCallHandled(call.id).catch(() => {});
  };

  /** Yeni sipariş ekranındaysa hemen, değilse ekran açılınca çalışır. */
  const onNewOrder = (work: () => string) => {
    if (pathname === NEW_ORDER) {
      toast.success(work());
    } else {
      setPendingWork(work);
      router.push(NEW_ORDER);
    }
  };

  /** Formdaki siparişe dokunmadan önce: kaydediliyorsa bekle. */
  const blockedBySave = () => {
    if (!isFormSaving()) return false;
    toast.info("Formdaki siparişin kaydı bitmedi", {
      description: "Önce onu tamamlayın, arayan sırada bekliyor.",
    });
    return true;
  };

  const parkOrWarn = () => {
    if (parkCurrent()) return true;
    toast.error("Sipariş bekletilemedi, form olduğu gibi duruyor");
    return false;
  };

  const takeOrder = (call: IncomingCall) => {
    onNewOrder(() => startNewOrder(toFill(call)));
    close(call);
  };

  const parkAndTake = (call: IncomingCall) => {
    if (blockedBySave() || (!form.editing && !parkOrWarn())) return;
    takeOrder(call);
  };

  const attach = (call: IncomingCall) => {
    if (blockedBySave()) return;
    toast.success(fillDraft(toFill(call)));
    close(call);
  };

  const resume = (order: ParkedOrder) => {
    if (form.busy && (blockedBySave() || !parkOrWarn())) return;
    onNewOrder(() => restoreParked(order));
  };

  return (
    <>
      <ParkedOrdersBar disabled={form.editing} onResume={resume} />
      {form.busy &&
        visible.map((call) => (
          <QueuedCall
            key={call.id}
            call={call}
            now={now}
            form={form}
            onPark={() => parkAndTake(call)}
            onAttach={() => attach(call)}
            onClose={() => close(call)}
          />
        ))}
      {!form.busy && visible.length > 0 && (
        <div
          role="status"
          className="fixed inset-x-3 top-14 z-50 mx-auto flex max-w-md flex-col gap-2 lg:top-4"
        >
          {visible.slice(0, MAX_CARDS).map((call) => (
            <BigCard
              key={call.id}
              call={call}
              now={now}
              onTake={() => takeOrder(call)}
              onClose={() => close(call)}
            />
          ))}
          {visible.length > MAX_CARDS && (
            <p className="rounded-xl bg-card px-3 py-2 text-center text-sm shadow-lg ring-1 ring-foreground/10">
              Sırada {visible.length - MAX_CARDS} arama daha var
            </p>
          )}
        </div>
      )}
    </>
  );
}

function BigCard({
  call,
  now,
  onTake,
  onClose,
}: {
  call: IncomingCall;
  now: number;
  onTake: () => void;
  onClose: () => void;
}) {
  return (
    <article className="rounded-2xl bg-card p-3 shadow-xl ring-1 ring-foreground/10 animate-in fade-in slide-in-from-top-4 motion-reduce:animate-none">
      <div className="mb-2 flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white">
          <PhoneIncoming className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">
            {calledAgo(call.at, now)}
            {call.test && " · deneme"}
          </p>
          <p className="text-lg font-bold leading-tight tabular-nums">
            {formatPhone(phoneKey(call.phone))}
          </p>
          {call.caller.name && <p className="truncate text-sm font-medium">{call.caller.name}</p>}
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="-mr-1 -mt-1 shrink-0"
          aria-label="Kartı kapat"
          onClick={onClose}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      <CallerDetails call={call} now={now} />
      <Button className="mt-3 h-11 w-full" onClick={onTake}>
        Sipariş al
      </Button>
    </article>
  );
}

// Sipariş girilirken gelen arama: formu kapatmayan ince şerit, dokununca açılır.
function QueuedCall({
  call,
  now,
  form,
  onPark,
  onAttach,
  onClose,
}: {
  call: IncomingCall;
  now: number;
  form: FormState;
  onPark: () => void;
  onAttach: () => void;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { address } = call.caller;
  const replaces = !!address && !!form.address && form.address !== address;

  return (
    <div
      role="status"
      data-arama="sira"
      className="shrink-0 border-b border-emerald-300 bg-emerald-50 text-sm text-emerald-950"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2 px-3 py-1.5 text-left"
      >
        <PhoneIncoming className="h-4 w-4 shrink-0 text-emerald-700" />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-semibold">Sırada:</span> {title(call)}
          <span className="text-emerald-800"> · {calledAgo(call.at, now)}</span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="px-3 pb-3">
          <p className="mb-1 font-semibold tabular-nums">
            {formatPhone(phoneKey(call.phone))}
            {call.caller.name && ` · ${call.caller.name}`}
          </p>
          <CallerDetails call={call} now={now} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button className="h-11" onClick={onPark}>
              {form.editing ? "Düzenlemeden çık, yeni sipariş aç" : "Beklet, yeni sipariş aç"}
            </Button>
            {!form.editing && (
              <Button variant="outline" className="h-11" onClick={onAttach}>
                Bu siparişin müşterisi
              </Button>
            )}
            <Button variant="ghost" className="h-11" onClick={onClose}>
              Sıradan çıkar
            </Button>
          </div>
          {form.editing && (
            <p className="mt-2 text-amber-800">Çıkarsanız kaydetmediğiniz değişiklikler silinir.</p>
          )}
          {!form.editing && replaces && (
            <p className="mt-2 text-amber-800">
              “Bu siparişin müşterisi” derseniz formdaki adres “{address}” olur.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
