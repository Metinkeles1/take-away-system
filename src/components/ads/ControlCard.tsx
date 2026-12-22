"use client";

import { useState } from "react";
import { Clock3, Pause, Play } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn, formatCurrencyShort, formatRelativeTime } from "@/lib/utils";
import type { AdCampaign, AdOverview } from "@/lib/ads/types";
import type { PendingCommand } from "./AdsPage";
import { commandText, dayTR } from "./format";

interface Props {
  data: AdOverview;
  onCommand: (c: PendingCommand) => void;
  onCancel: (id: string) => void;
  /** Köprü kurulu değilse ya da eskiyse: kurulum adımlarını açar. */
  onSetup?: () => void;
}

export function adStatus(data: AdOverview): { text: string; dot: string } {
  const list = data.account?.campaigns ?? [];
  if (data.bridge === "none" || data.bridge === "old" || !list.length) {
    return {
      text: data.lastAdDate ? `Son reklam: ${dayTR(data.lastAdDate, true)}` : "Henüz reklam verisi yok",
      dot: "bg-slate-400",
    };
  }
  if (!list.some((c) => c.status === "ENABLED")) return { text: "Reklam durduruldu", dot: "bg-slate-400" };
  if (data.advice.some((a) => a.id === "not-showing")) {
    return { text: "Reklam açık ama gösterilmiyor", dot: "bg-amber-500" };
  }
  return { text: "Reklam yayında", dot: "bg-emerald-500" };
}

export function ControlCard({ data, onCommand, onCancel, onSetup }: Props) {
  const { account, settings, monthCost } = data;
  const h = adStatus(data);
  const cap = settings.monthlyCap;
  const capPct = cap ? Math.min(100, (monthCost / cap) * 100) : 0;

  return (
    <Card className="min-h-0 gap-0 overflow-y-auto p-0 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3">
        <div>
          <p className="flex items-center gap-2 text-lg font-bold tracking-tight sm:text-xl">
            <span className={cn("size-2.5 rounded-full", h.dot)} />
            {h.text}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {account?.lastSeenAt
              ? `Google'dan son haber: ${formatRelativeTime(account.lastSeenAt)}`
              : "Google'dan henüz haber gelmedi"}
          </p>
        </div>
        <dl className="flex gap-6 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Bugün harcanan</dt>
            <dd className="text-lg font-bold tabular-nums">{formatCurrencyShort(data.today.cost)}</dd>
          </div>
          <div className="min-w-32">
            <dt className="text-xs text-muted-foreground">Bu ay harcanan</dt>
            <dd className="text-lg font-bold tabular-nums">
              {formatCurrencyShort(monthCost)}
              {cap > 0 && (
                <span className="text-xs font-normal text-muted-foreground"> / {formatCurrencyShort(cap)}</span>
              )}
            </dd>
            {cap > 0 && (
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div
                  className={cn(
                    "h-full rounded-full",
                    capPct >= 100 ? "bg-rose-500" : capPct >= 80 ? "bg-amber-500" : "bg-emerald-500",
                  )}
                  style={{ width: `${capPct}%` }}
                />
              </div>
            )}
          </div>
        </dl>
      </div>

      {onSetup && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t bg-amber-50 px-4 py-2.5 text-sm dark:bg-amber-950/30">
          <p className="min-w-56 flex-1">
            Reklamı buradan yönetmek için Google Ads&apos;teki köprü {data.bridge === "old" ? "yenilenmeli" : "kurulmalı"}.
          </p>
          <Button size="sm" onClick={onSetup}>
            Nasıl yapılır?
          </Button>
        </div>
      )}
      {account?.campaigns.map((c) => (
        <CampaignRow key={`${c.id}-${c.dailyBudget}`} c={c} data={data} onCommand={onCommand} onCancel={onCancel} />
      ))}
      {!!account?.campaigns.length && !account.canManage && (
        <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          Şu an sadece izleniyor. Buradan yönetmek için köprü script&apos;inde YONETIM: true olmalı.
        </p>
      )}
    </Card>
  );
}

function CampaignRow({ c, data, onCommand, onCancel }: { c: AdCampaign } & Omit<Props, "onSetup">) {
  const [budget, setBudget] = useState(String(Math.round(c.dailyBudget)));
  const canManage = data.account?.canManage ?? false;
  const max = data.account?.maxDailyBudget ?? 0;
  const on = c.status === "ENABLED";
  const pending = data.commands.filter((x) => x.status === "pending" && x.campaignId === c.id);
  const amount = Number(budget);
  const budgetOk = Number.isInteger(amount) && amount >= 20 && amount <= max;
  const changed = budget !== "" && amount !== Math.round(c.dailyBudget);
  const base = { campaignId: c.id, campaignName: c.name };

  return (
    <div className="border-t px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-48 flex-1">
          <p className="truncate text-sm font-medium" title={c.name}>
            {c.name}
          </p>
          <p className="text-xs text-muted-foreground">
            {on ? "Açık" : "Duruyor"}
            {c.dailyBudget > 0 && ` · günde ${formatCurrencyShort(c.dailyBudget)}`}
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {c.dailyBudget > 0 && !c.budgetShared && (
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (changed && budgetOk) onCommand({ ...base, action: "budget", amount });
                }}
              >
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>
                    Günlük <span className="hidden sm:inline">bütçe </span>₺
                  </span>
                  <Input
                    value={budget}
                    onChange={(e) => setBudget(e.target.value.replace(/\D/g, ""))}
                    inputMode="numeric"
                    aria-invalid={changed && !budgetOk}
                    className="h-9 w-16 text-foreground sm:w-20"
                  />
                </label>
                <Button type="submit" variant="outline" disabled={!changed || !budgetOk}>
                  Değiştir
                </Button>
              </form>
            )}
            <Button
              variant={on ? "outline" : "default"}
              onClick={() => onCommand({ ...base, action: on ? "pause" : "enable" })}
            >
              {on ? <Pause /> : <Play />}
              {on ? "Durdur" : "Başlat"}
            </Button>
          </div>
        )}
      </div>
      {canManage && changed && !budgetOk && (
        <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
          Bütçe ₺20 ile ₺{max} arasında olmalı. Üst sınır köprü script&apos;inde yazar.
        </p>
      )}
      {pending.map((p) => (
        <div
          key={p.id}
          className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:bg-blue-950/40 dark:text-blue-200"
        >
          <Clock3 className="size-3.5 shrink-0" />
          <span className="min-w-40 flex-1">
            <b>{commandText(p)}</b>: sırada, en geç 1 saat içinde uygulanır.
          </span>
          <button type="button" onClick={() => onCancel(p.id)} className="font-medium underline underline-offset-4">
            Vazgeç
          </button>
        </div>
      ))}
    </div>
  );
}
