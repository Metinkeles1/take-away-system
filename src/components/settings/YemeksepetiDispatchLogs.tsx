"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, CheckCircle2, Copy, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";

import {
  getYemeksepetiDispatchState,
  setYemeksepetiAutoAccept,
  setYemeksepetiAutoDispatch,
} from "@/actions/yemeksepeti";
import type { DispatchLogRow } from "@/lib/yemeksepeti/dispatch";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

const KIND_LABEL: Record<string, string> = {
  queued: "Sıraya alındı",
  attempt: "Denendi",
  learned: "Kasada elle basıldı",
  skipped: "Gönderilmedi",
};

// Gönderme yolları (eklenti v0.7) — kayıtta okunur ad.
const VIA_LABEL: Record<string, string> = {
  page: "sayfadan",
  background: "arka plandan",
  "page-exact": "panelin başlıklarıyla",
  "page-xhr": "panelin XHR'ı ile",
  "page-wrapped": "panelin fetch'i ile",
  "page-fetch": "eski yol",
  "ui-click": "butona tıklayarak",
};

function rowTone(r: DispatchLogRow): string {
  if (r.kind === "attempt") return r.ok ? "bg-emerald-500" : "bg-rose-500";
  if (r.kind === "learned") return "bg-sky-500";
  if (r.kind === "skipped") return "bg-amber-500";
  return "bg-muted-foreground/40";
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

const ACCEPT_MINUTES = [0, 30, 40, 50, 60] as const; // 0 = Yemeksepeti'nin önerdiği süre

// Otomatik "yola çıktı" — aç/kapa + son denemelerin kaydı. "Kayıtları kopyala"
// ile tümü panoya alınır (geliştiriciye iletmek için). Kayıtlarda giriş
// anahtarı ve müşteri bilgisi YOK; sadece gönderilen içerik ve sonuç.
export function YemeksepetiDispatchLogs() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [accept, setAccept] = useState<{ on: boolean; minutes: number } | null>(null);
  const [logs, setLogs] = useState<DispatchLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const s = await getYemeksepetiDispatchState();
      setEnabled(s.enabled);
      setAccept(s.accept);
      setLogs(s.logs);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void getYemeksepetiDispatchState()
      .then((s) => {
        setEnabled(s.enabled);
        setAccept(s.accept);
        setLogs(s.logs);
      })
      .finally(() => setLoading(false));
  }, []);

  const toggle = async (on: boolean) => {
    setEnabled(on);
    const res = await setYemeksepetiAutoDispatch(on);
    if (!res.ok) {
      setEnabled(!on);
      toast.error("Kaydedilemedi");
    }
  };

  const patchAccept = async (patch: { on?: boolean; minutes?: number }) => {
    if (!accept) return;
    const prev = accept;
    setAccept({ ...accept, ...patch });
    const res = await setYemeksepetiAutoAccept(patch);
    if (!res.ok) {
      setAccept(prev);
      toast.error("Kaydedilemedi");
    } else if (patch.on !== undefined) {
      toast.success(patch.on ? "Otomatik kabul açıldı" : "Otomatik kabul kapatıldı");
    }
  };

  const copy = async () => {
    const text = JSON.stringify(logs, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Kopyalanamadı");
    }
  };

  const okCount = logs.filter((l) => l.kind === "attempt" && l.ok).length;
  const failCount = logs.filter((l) => l.kind === "attempt" && !l.ok).length;
  const learned = logs.some((l) => l.kind === "learned" && l.responseState === "CLOSED");
  const winner = logs.find((l) => l.kind === "attempt" && l.ok && l.via)?.via;

  return (
    <div className="mt-4 border-t pt-4">
      <div className="mb-2 flex items-center gap-2">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 text-sm font-semibold">Otomatik kabul</p>
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <Checkbox
            checked={accept?.on ?? false}
            disabled={accept === null}
            onCheckedChange={(v) => void patchAccept({ on: v === true })}
          />
          {accept?.on ? "Açık" : "Kapalı"}
        </label>
      </div>
      <p className="mb-2 text-xs text-muted-foreground">
        Yeni Yemeksepeti siparişi gelince kasadaki eklenti siparişi kendisi kabul eder (yaklaşık 20–40
        sn içinde) ve kasa fişi kendiliğinden basılır. Kasada elle kabul ettiğiniz siparişin fişi basılmaz.
        Kasada Yemeksepeti paneli ve kasa yazıcı programı açık olmalı.
        İleri tarihli siparişler elle kabul edilir.
      </p>
      {accept?.on && (
        <div className="mb-4">
          <p className="mb-1.5 text-xs text-muted-foreground">Müşteriye bildirilen teslim süresi</p>
          <div className="flex flex-wrap gap-1.5">
            {ACCEPT_MINUTES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  if (m !== accept.minutes) void patchAccept({ minutes: m });
                }}
                className={
                  "rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
                  (m === accept.minutes ? "border-orange-500 bg-orange-500 text-white" : "hover:bg-muted")
                }
              >
                {m === 0 ? "Yemeksepeti önerisi" : `${m} dk`}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mb-2 mt-4 flex items-center gap-2 border-t pt-4">
        <Send className="h-4 w-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 text-sm font-semibold">Otomatik &quot;yola çıktı&quot;</p>
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <Checkbox
            checked={enabled ?? false}
            disabled={enabled === null}
            onCheckedChange={(v) => void toggle(v === true)}
          />
          {enabled ? "Açık" : "Kapalı"}
        </label>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        Kurye &quot;Yola çıktım&quot; deyince kasadaki eklenti Yemeksepeti&apos;ye &quot;yola
        çıktı&quot; gönderir. Gönderilemezse kayıtta görünür, o zaman kasada elle basın.
      </p>

      <div className="mb-2 flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 text-muted-foreground">
          {logs.length === 0
            ? "Henüz kayıt yok."
            : `${okCount} başarılı · ${failCount} başarısız${learned ? " · doğru biçim öğrenildi" : ""}${
                winner ? ` · tutan yol: ${VIA_LABEL[winner] ?? winner}` : ""
              }`}
        </span>
        <Button variant="outline" size="sm" className="h-8" onClick={() => void load()}>
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          Yenile
        </Button>
        <Button size="sm" className="h-8" onClick={() => void copy()} disabled={logs.length === 0}>
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Kopyalandı" : "Kayıtları kopyala"}
        </Button>
      </div>

      {logs.length > 0 && (
        <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border text-xs">
          {logs.map((r) => (
            <li key={r.id} className="flex gap-2 px-3 py-2">
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", rowTone(r))} />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2">
                  <span className="font-medium">{KIND_LABEL[r.kind] ?? r.kind}</span>
                  {r.shortCode && <span className="tabular-nums">#{r.shortCode}</span>}
                  {r.kind === "attempt" && (
                    <span className={r.ok ? "text-emerald-600" : "text-rose-600"}>
                      {r.ok ? "başarılı" : "başarısız"}
                    </span>
                  )}
                  <span className="ml-auto tabular-nums text-muted-foreground">{timeLabel(r.at)}</span>
                </p>
                {(r.note || r.httpStatus != null || r.responseState || r.via || r.extVersion) && (
                  <p className="text-muted-foreground">
                    {[
                      r.note,
                      r.via ? (VIA_LABEL[r.via] ?? r.via) : null,
                      r.extVersion ? `eklenti v${r.extVersion}` : null,
                      r.httpStatus != null ? `HTTP ${r.httpStatus}` : null,
                      r.responseState ? `durum: ${r.responseState}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                {r.clickTexts?.length ? (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Tıklanan: {r.clickTexts.map((t) => `"${t}"`).join(" → ")}
                  </p>
                ) : null}
                {r.requestBody && (
                  <p className="mt-0.5 break-all font-mono text-[11px] text-foreground/80">{r.requestBody}</p>
                )}
                {r.responseInfo && (
                  <p className="mt-0.5 break-all text-[11px] text-rose-600">{r.responseInfo}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
