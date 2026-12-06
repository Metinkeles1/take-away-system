"use client";

// Açık hesap tahsilat kayıtları (panel). Her satır bir tahsilat: panelden
// kuryeye gönderilen görev ya da kuryenin sipariş teslimiyle kapıda aldığı borç.
// Kim, ne zaman gönderildi / yola çıktı / aldı, kaç dakika sürdü, ne kadar ve
// hangi yöntemle — hepsi buradan okunur.

import { memo, useState } from "react";
import {
  Bike,
  CheckCircle2,
  ChevronDown,
  Clock,
  HandCoins,
  Loader2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn, formatCurrency } from "@/lib/utils";
import { RelativeTime } from "@/components/RelativeTime";
import type { CollectionTaskView } from "@/types";

const METHOD_LABEL: Record<string, string> = {
  cash: "Nakit",
  card: "Kart",
  online: "Online",
  meal_card: "Yemek Kartı",
  iban: "IBAN",
};

const STATUS: Record<
  CollectionTaskView["status"],
  { label: string; className: string }
> = {
  pending: { label: "Kurye bekleniyor", className: "bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200" },
  "on-the-way": { label: "Kurye yolda", className: "bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200" },
  collected: { label: "Tahsil edildi", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200" },
  failed: { label: "Alınamadı", className: "bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200" },
  cancelled: { label: "İptal", className: "bg-muted text-muted-foreground" },
};

const EVENT_LABEL: Record<string, string> = {
  created: "Kuryeye gönderildi",
  started: "Yola çıktı",
  released: "Kurye bıraktı",
  collected: "Tahsil edildi",
  failed: "Alınamadı",
  cancelled: "İptal edildi",
  closed: "Kapandı",
};

export const fmtTime = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleTimeString("tr-TR", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Istanbul",
      })
    : "—";

const fmtDay = (iso: string) =>
  new Date(iso).toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Istanbul",
  });

export function durationLabel(min?: number): string | null {
  if (min == null) return null;
  if (min < 60) return `${min} dk`;
  return `${Math.floor(min / 60)} sa ${min % 60} dk`;
}

// Müşteri kartındaki canlı durum rozeti ("Ali yolda · 12 dk").
export function ActiveTaskBadge({ task }: { task: CollectionTaskView }) {
  const since = task.startedAt ?? task.createdAt;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold",
        STATUS[task.status].className,
      )}
      title={`Gönderildi ${fmtTime(task.createdAt)}${task.startedAt ? ` · yola çıktı ${fmtTime(task.startedAt)}` : ""}`}
    >
      <Bike className="h-3 w-3" />
      {task.status === "on-the-way" ? `${task.courier ?? "Kurye"} yolda` : "Kurye bekleniyor"}
      {" · "}
      <RelativeTime date={since} />
    </span>
  );
}

// "Kuryeyle tahsil et" onayı — kuryeye isteğe bağlı not.
export function SendCollectionDialog({
  target,
  onClose,
  onSend,
}: {
  target: { name: string; phone: string; address: string; totalDue: number } | null;
  onClose: () => void;
  onSend: (note: string) => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={!!target}
      onOpenChange={(o) => {
        if (!o && !busy) {
          setNote("");
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HandCoins className="h-5 w-5 text-violet-600" />
            Kuryeyle tahsil et
          </DialogTitle>
          <DialogDescription>
            Kurye ekranına sipariş olmayan bir tahsilat görevi düşer. Fiş basılmaz,
            mutfağa bir şey gitmez.
          </DialogDescription>
        </DialogHeader>
        {target && (
          <div className="space-y-3">
            <div className="rounded-lg bg-violet-50 p-3 text-sm ring-1 ring-violet-200 dark:bg-violet-950/30 dark:ring-violet-900">
              <p className="font-semibold">{target.name}</p>
              <p className="text-xs text-muted-foreground">{target.address}</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-violet-800 dark:text-violet-200">
                {formatCurrency(target.totalDue)}
              </p>
            </div>
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Kuryeye not (isteğe bağlı) — örn. akşam 6'dan sonra evde"
              rows={2}
            />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button
            className="bg-violet-600 hover:bg-violet-700"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSend(note);
                setNote("");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Kuryeye Gönder
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const TaskRow = memo(function TaskRow({
  task,
  onCancel,
}: {
  task: CollectionTaskView;
  onCancel: (t: CollectionTaskView) => void;
}) {
  const [open, setOpen] = useState(false);
  const st = STATUS[task.status];
  const active = task.status === "pending" || task.status === "on-the-way";
  const amount = task.status === "collected" ? task.collectedAmount ?? 0 : task.expectedAmount;
  const trip = durationLabel(task.tripMin);
  const total = durationLabel(task.durationMin);

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
      >
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
            task.status === "collected"
              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/70 dark:text-emerald-300"
              : task.status === "failed"
                ? "bg-rose-100 text-rose-700 dark:bg-rose-900/70 dark:text-rose-300"
                : "bg-violet-100 text-violet-700 dark:bg-violet-900/70 dark:text-violet-300",
          )}
        >
          {task.status === "collected" ? (
            <CheckCircle2 className="h-4.5 w-4.5" />
          ) : task.status === "failed" || task.status === "cancelled" ? (
            <XCircle className="h-4.5 w-4.5" />
          ) : (
            <Bike className="h-4.5 w-4.5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium">{task.customer.name}</span>
            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", st.className)}>
              {st.label}
            </span>
            {task.kind === "door" && (
              <span className="hidden shrink-0 text-[10px] text-muted-foreground sm:inline">
                sipariş teslimiyle
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {fmtDay(task.createdAt)} · {task.courier ?? "kurye seçilmedi"}
            {task.payment && ` · ${METHOD_LABEL[task.payment.method] ?? task.payment.method}`}
            {trip && ` · yolda ${trip}`}
            {!trip && total && task.kind === "task" && ` · ${total}`}
            {task.failReason && ` · ${task.failReason}`}
          </p>
        </div>
        <span
          className={cn(
            "shrink-0 font-semibold tabular-nums",
            task.status === "collected" ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground",
          )}
        >
          {formatCurrency(amount)}
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="space-y-3 bg-muted/20 px-4 py-3 sm:pl-16">
          {/* Süre özeti */}
          {task.kind === "task" && (
            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-md bg-background p-2 ring-1 ring-border">
                <p className="text-muted-foreground">Gönderildi</p>
                <p className="font-semibold tabular-nums">{fmtTime(task.createdAt)}</p>
              </div>
              <div className="rounded-md bg-background p-2 ring-1 ring-border">
                <p className="text-muted-foreground">Yola çıktı</p>
                <p className="font-semibold tabular-nums">{fmtTime(task.startedAt)}</p>
              </div>
              <div className="rounded-md bg-background p-2 ring-1 ring-border">
                <p className="text-muted-foreground">{task.status === "failed" ? "Dönüş" : "Tahsil"}</p>
                <p className="font-semibold tabular-nums">{fmtTime(task.collectedAt ?? task.failedAt)}</p>
              </div>
            </div>
          )}
          {(trip || total) && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Clock className="h-3.5 w-3.5" />
              {trip && <>Yoldan tahsilata <b className="text-foreground">{trip}</b></>}
              {trip && total && " · "}
              {total && <>Gönderimden itibaren toplam <b className="text-foreground">{total}</b></>}
            </p>
          )}
          {task.note && (
            <p className="text-xs">
              <span className="text-muted-foreground">Panel notu:</span> {task.note}
            </p>
          )}

          {/* Olay günlüğü */}
          <ol className="space-y-1 border-l-2 border-muted pl-3 text-xs">
            {task.events.map((e, i) => (
              <li key={i}>
                <span className="font-semibold tabular-nums">{fmtTime(e.at)}</span>{" "}
                {EVENT_LABEL[e.type] ?? e.type}
                {e.by && <span className="text-muted-foreground"> · {e.by}</span>}
                {e.note && <span className="text-muted-foreground"> — {e.note}</span>}
              </li>
            ))}
          </ol>

          {task.status === "collected" &&
            task.payment &&
            (task.payment.method === "cash" || task.payment.method === "card") && (
              <p className="text-xs text-muted-foreground">
                Kasaya teslim:{" "}
                {task.handedOverAt ? (
                  <b className="text-foreground">{fmtTime(task.handedOverAt)}</b>
                ) : (
                  <b className="text-amber-700 dark:text-amber-300">henüz kuryede</b>
                )}
              </p>
            )}

          {active && (
            <Button
              size="sm"
              variant="outline"
              className="text-rose-600 hover:text-rose-700"
              onClick={() => onCancel(task)}
            >
              Görevi iptal et
            </Button>
          )}
        </div>
      )}
    </div>
  );
});

export const CollectionTaskLog = memo(function CollectionTaskLog({
  tasks,
  onCancel,
}: {
  tasks: CollectionTaskView[];
  onCancel: (t: CollectionTaskView) => void;
}) {
  const collected = tasks.filter((t) => t.status === "collected");
  const sum = collected.reduce((s, t) => s + (t.collectedAmount ?? 0), 0);
  const trips = collected.map((t) => t.tripMin).filter((m): m is number => m != null);
  const avgTrip = trips.length ? Math.round(trips.reduce((s, m) => s + m, 0) / trips.length) : null;

  return (
    <Card className="overflow-hidden border-violet-200/80 dark:border-violet-900/70">
      <CardContent className="p-0">
        <div className="flex items-center gap-3 border-b bg-violet-50/60 px-4 py-3.5 dark:bg-violet-950/20">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-violet-100 text-violet-700 dark:bg-violet-900/70 dark:text-violet-300">
            <Bike className="h-4.5 w-4.5" />
          </span>
          <div>
            <h2 className="font-semibold">Kurye Tahsilat Kayıtları</h2>
            <p className="text-xs text-muted-foreground">
              {tasks.length} kayıt · {collected.length} tahsil · {formatCurrency(sum)}
              {avgTrip != null && ` · ort. yolda ${durationLabel(avgTrip)}`}
            </p>
          </div>
        </div>
        {tasks.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">
            Bu dönemde kuryeyle yapılan tahsilat yok.
          </div>
        ) : (
          <div className="divide-y">
            {tasks.map((t) => (
              <TaskRow key={t.id} task={t} onCancel={onCancel} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
});
