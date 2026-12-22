"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ChartNoAxesColumn, Clock3, History, LayoutDashboard, RefreshCw, Settings2, SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ALL_DAYS, type AdAction, type AdOverview, type AdPanelRequest } from "@/lib/ads/types";
import { AdviceList } from "./AdviceList";
import { ChangeLog } from "./ChangeLog";
import { adStatus, ControlCard } from "./ControlCard";
import { EffectCard } from "./EffectCard";
import { NumbersCard } from "./NumbersCard";
import { ResultsCard } from "./ResultsCard";
import { SettingsDialog } from "./SettingsDialog";
import { SetupDialog } from "./SetupDialog";
import { commandText, num } from "./format";

type Tab = "ozet" | "oneri" | "etki" | "rakam" | "kayit";
const TABS: { id: Tab; label: string; icon: React.ElementType; mobileOnly?: boolean }[] = [
  { id: "ozet", label: "Özet", icon: LayoutDashboard },
  { id: "oneri", label: "Yönet", icon: SlidersHorizontal, mobileOnly: true }, // geniş ekranda Özet'in içinde
  { id: "etki", label: "Etkisi", icon: ChartNoAxesColumn },
  { id: "rakam", label: "Saatler", icon: Clock3 },
  { id: "kayit", label: "Geçmiş", icon: History },
];

const REFRESH_MS = 60_000;
// Google günlük bütçeyi ayda ortalama 30,4 günle çarpar; tek gün bunun üstüne çıkabilir.
const DAYS_IN_MONTH = 30.4;

export interface PendingCommand {
  campaignId: string;
  campaignName: string;
  action: AdAction;
  amount?: number;
}

async function send(body: AdPanelRequest): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/ads/panel", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await res.json()) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: "Bağlantı kurulamadı" };
  }
}

export function AdsPage() {
  const [tab, setTab] = useState<Tab>("ozet");
  const [setupOpen, setSetupOpen] = useState(false);
  const [days, setDays] = useState(ALL_DAYS);
  const [data, setData] = useState<AdOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirm, setConfirm] = useState<PendingCommand | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const res = await fetch(`/api/ads/panel?days=${days}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const next = (await res.json()) as AdOverview;
      if (id !== request.current) return; // dönem değişti, eski cevap
      setData(next);
      setError(false);
    } catch {
      if (id === request.current) setError(true);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  const refresh = () => {
    setLoading(true);
    void load();
  };

  const run = async (body: AdPanelRequest, okText: string) => {
    const r = await send(body);
    if (r.ok) toast.success(okText);
    else toast.error(r.error ?? "Yapılamadı");
    await load();
    return r.ok;
  };

  const setupNeeded = data?.bridge === "none" || data?.bridge === "old";

  const changeDays = (d: number) => {
    setLoading(true);
    setDays(d);
  };
  const status = data && adStatus(data);
  const control = data && (
    <ControlCard
      data={data}
      onSetup={setupNeeded ? () => setSetupOpen(true) : undefined}
      onCommand={setConfirm}
      onCancel={(id) => void run({ type: "cancel", id }, "Talimattan vazgeçildi")}
    />
  );
  const advice = data && (
    <AdviceList
      advice={data.advice}
      onSettings={() => setSettingsOpen(true)}
      onCommand={(c) =>
        setConfirm({
          ...c,
          campaignName: data.account?.campaigns.find((x) => x.id === c.campaignId)?.name ?? "",
        })
      }
    />
  );

  return (
    // Tek ekran: sayfa kaymaz, uzun listeler kendi kutusunda kayar.
    <main className="flex h-full flex-col gap-3 overflow-hidden p-3 sm:p-4 lg:px-6">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="text-xl font-bold tracking-tight">Reklam</h1>
        {status && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground lg:hidden">
            <span className={cn("size-2 rounded-full", status.dot)} />
            {status.text}
          </p>
        )}
        <div
          role="tablist"
          aria-label="Reklam bölümleri"
          className="order-last flex w-full gap-1 rounded-xl border bg-card p-1 shadow-xs sm:order-0 sm:ml-3 sm:w-auto"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "flex flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-lg px-1 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-9 sm:flex-row sm:gap-2 sm:px-4 sm:text-sm",
                tab === t.id
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
                t.mobileOnly && "lg:hidden",
              )}
            >
              <t.icon className="size-4" aria-hidden />
              {t.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={refresh} disabled={loading} aria-label="Yenile">
            <RefreshCw className={cn(loading && "animate-spin")} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setSettingsOpen(true)}
            disabled={!data?.account}
            aria-label="Reklam ayarları"
          >
            <Settings2 />
          </Button>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 px-4 py-2 text-sm text-rose-700 dark:bg-rose-950/30 dark:text-rose-300"
        >
          Reklam verisi yüklenemedi{data ? "; ekrandaki rakamlar eski olabilir" : ""}.
          <Button variant="outline" size="sm" onClick={refresh}>
            Tekrar dene
          </Button>
        </div>
      )}

      {!data ? (
        !error && (
          <>
            <Skeleton className="h-36 shrink-0 rounded-xl" />
            <Skeleton className="min-h-0 flex-1 rounded-xl" />
          </>
        )
      ) : tab === "ozet" ? (
        <>
          <div className="hidden max-h-1/2 shrink-0 lg:flex lg:flex-col">{control}</div>
          <div className="flex min-h-0 flex-1 gap-3">
            <ResultsCard data={data} days={days} onDays={changeDays} />
            <div className="hidden min-h-0 w-2/5 max-w-md shrink-0 lg:flex lg:flex-col">{advice}</div>
          </div>
        </>
      ) : tab === "oneri" ? (
        <>
          <div className="flex max-h-1/2 shrink-0 flex-col">{control}</div>
          <div className="flex min-h-0 flex-1 flex-col">{advice}</div>
        </>
      ) : tab === "etki" ? (
        <EffectCard effect={data.effect} weeks={data.weeks} className="flex-1" />
      ) : tab === "rakam" ? (
        <NumbersCard
          data={data}
          days={days}
          onDays={changeDays}
        />
      ) : (
        <ChangeLog
          commands={data.commands}
          canManage={data.account?.canManage ?? false}
          onUndo={setConfirm}
        />
      )}

      {data && setupNeeded && (
        <SetupDialog open={setupOpen} onOpenChange={setSetupOpen} isUpgrade={data.bridge === "old"} />
      )}

      {data && settingsOpen && (
        <SettingsDialog
          settings={data.settings}
          canManage={data.account?.canManage ?? false}
          maxDailyBudget={data.account?.maxDailyBudget ?? 0}
          onClose={() => setSettingsOpen(false)}
          onSave={async (settings) => {
            if (await run({ type: "settings", settings }, "Ayarlar kaydedildi")) setSettingsOpen(false);
          }}
        />
      )}

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm && commandText(confirm)}?</AlertDialogTitle>
            <AlertDialogDescription>
              Kampanya: {confirm?.campaignName}.{" "}
              {confirm?.action === "budget" &&
                `Ayda en fazla yaklaşık ₺${num((confirm.amount ?? 0) * DAYS_IN_MONTH)} harcanır. `}
              {confirm?.action === "enable" && "Reklam para harcamaya başlar. "}
              Köprü bir sonraki gelişinde (en geç 1 saat içinde) Google Ads&apos;te uygular; o ana kadar
              vazgeçebilirsiniz.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Vazgeç</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!confirm) return;
                const { campaignId, action, amount } = confirm;
                void run({ type: "command", campaignId, action, amount }, "Talimat sıraya alındı");
              }}
            >
              Onayla
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
