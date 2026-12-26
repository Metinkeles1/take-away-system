"use client";

import { Download, Loader2, Monitor, Printer, Trash2, Undo2 } from "lucide-react";

import {
  forgetPrintAgentDevice,
  requestPrintAgentTest,
  requestPrintAgentUninstall,
  updatePrintAgentDevice,
  type PrintAgentDeviceRow,
  type PrintAgentJobRow,
} from "@/actions/printAgent";
import { PrintAgentLog } from "./PrintAgentLog";
import { Button } from "@/components/ui/button";
import { Details, SettingsCard, StatusLine, Switch } from "./ui";
import { usePrintAgent, type RunPrintAgentAction } from "./usePrintAgent";

function formatAgo(iso: string): string {
  const secs = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 60) return "az önce";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins} dk önce`;
  return new Date(iso).toLocaleString("tr-TR", {
    timeZone: "Europe/Istanbul",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const STEPS = [
  "Fiş yazıcısı bağlı bilgisayarda bu sayfayı açıp kurulum dosyasını indirin.",
  "Tarayıcı “zararlı olabilir” derse “Sakla”ya basın. İnen TrendyolYazici-Kurulum.bat dosyasına çift tıklayın; Windows uyarı verirse “Ek bilgi → Yine de çalıştır” deyin.",
  "“KURULUM TAMAMLANDI” yazınca pencereyi kapatın. Program görünmez çalışır, bilgisayar her açıldığında kendiliğinden başlar ve kendini günceller.",
  "Bilgisayar yukarıdaki listede belirir: yazıcısını seçip “Deneme fişi”ne basın.",
];

function JobRow({ j }: { j: PrintAgentJobRow }) {
  const time = new Date(j.at).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
  const title =
    j.kind === "test"
      ? `Deneme fişi · ${j.accountName ?? ""}`
      : `#${j.orderNumber ?? "?"}${j.accountName ? ` · ${j.accountName}` : ""}`;
  const accept =
    j.kind === "test" || j.acceptOk === null ? null : j.acceptOk ? (
      <span className="text-emerald-600">Kabul ✓</span>
    ) : (
      <span className="text-rose-600" title={j.acceptError ?? undefined}>
        Kabul ✗
      </span>
    );
  const print = j.printed ? (
    <span className="text-emerald-600" title={j.printedBy ? `${j.printedBy} bastı` : undefined}>
      Fiş ✓
    </span>
  ) : j.printError ? (
    <span className="text-rose-600" title={j.printError}>
      Fiş ✗
    </span>
  ) : null;
  return (
    <li className="flex items-center gap-2 text-xs">
      <span className="w-10 shrink-0 tabular-nums text-muted-foreground">{time}</span>
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {accept}
      {print}
    </li>
  );
}

function DeviceRow({
  d,
  busy,
  run,
}: {
  d: PrintAgentDeviceRow;
  busy: string | null;
  run: RunPrintAgentAction;
}) {
  const k = (s: string) => `${d.deviceId}:${s}`;
  const name = d.host || "Bilgisayar";
  const printers =
    d.printerName && !d.printers.includes(d.printerName) ? [...d.printers, d.printerName] : d.printers;

  const state = d.uninstallPending
    ? d.online
      ? "Kaldırılıyor…"
      : "Açıldığında kendini kaldıracak"
    : d.online
      ? `Çalışıyor · son sinyal ${formatAgo(d.lastSeenAt!)}`
      : d.lastSeenAt
        ? `Kapalı — son sinyal ${formatAgo(d.lastSeenAt)}`
        : "Henüz sinyal yok";

  return (
    <li className="rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${d.uninstallPending ? "bg-amber-500" : d.online ? "bg-emerald-500" : "bg-rose-500"
            }`}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="truncate text-xs text-muted-foreground">{state}</p>
        </div>
        {d.uninstallPending ? (
          <div className="flex shrink-0 gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={busy === k("undo")}
              onClick={() =>
                void run(k("undo"), () => requestPrintAgentUninstall(d.deviceId, true), "Kaldırma iptal edildi")
              }
            >
              <Undo2 className="h-4 w-4" />
              Vazgeç
            </Button>
            {!d.online && (
              <Button
                size="sm"
                variant="ghost"
                className="text-rose-600"
                disabled={busy === k("forget")}
                title="Bilgisayardan zaten silindiyse listeden kaldırır"
                onClick={() => void run(k("forget"), () => forgetPrintAgentDevice(d.deviceId), "Listeden silindi")}
              >
                <Trash2 className="h-4 w-4" />
                Listeden sil
              </Button>
            )}
          </div>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0 text-rose-600"
            disabled={busy === k("uninstall")}
            onClick={() => {
              if (
                !confirm(
                  `“${name}” bilgisayarından program kaldırılsın mı?\n\nAçıksa birkaç saniye içinde, kapalıysa ilk açılışında kendini kaldırır ve otomatik başlamaz. Tekrar kurmak için kurulum dosyasını yeniden indirmeniz gerekir.`,
                )
              )
                return;
              void run(
                k("uninstall"),
                () => requestPrintAgentUninstall(d.deviceId),
                d.online ? "Birkaç saniye içinde kaldırılacak" : "Bilgisayar açılınca kaldırılacak",
              );
            }}
          >
            <Trash2 className="h-4 w-4" />
            Kaldır
          </Button>
        )}
      </div>

      {!d.uninstallPending && (
        <div className="mt-3 space-y-2">
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              {d.print ? "Bu bilgisayar fiş basar." : "Bu bilgisayar fiş basmaz."}
            </p>
            <Switch
              on={d.print}
              busy={busy === k("print")}
              label={`${name} fiş yazdırma`}
              onToggle={() =>
                void run(
                  k("print"),
                  () => updatePrintAgentDevice(d.deviceId, { print: !d.print }),
                  d.print ? `${name}: fiş kapatıldı` : `${name}: fiş açıldı`,
                )
              }
            />
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              value={d.printerName}
              disabled={busy === k("printer") || printers.length === 0}
              onChange={(e) =>
                void run(
                  k("printer"),
                  () => updatePrintAgentDevice(d.deviceId, { printerName: e.target.value }),
                  "Yazıcı kaydedildi",
                )
              }
              className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
              aria-label={`${name} yazıcı`}
            >
              <option value="">
                {printers.length === 0 ? "Yazıcı listesi gelmedi" : "Otomatik (fiş yazıcısını kendisi bulur)"}
              </option>
              {printers.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              size="sm"
              disabled={!d.online || busy === k("test") || d.testPending}
              onClick={() =>
                void run(k("test"), () => requestPrintAgentTest(d.deviceId), "Deneme fişi birkaç saniye içinde basılır")
              }
            >
              {busy === k("test") || d.testPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Printer className="h-4 w-4" />
              )}
              Deneme fişi
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

// Kasa bilgisayarlarındaki "Trendyol Yazıcı" programı: fişleri basar, yeni
// Trendyol siparişlerini kabul eder. Bilgisayarlar + kurulum + geçmiş (otomatik
// kabul anahtarı TrendyolAutoAcceptCard'da).
export function TrendyolPrintAgentCard() {
  const { status: s, loading, busy, load, run, online } = usePrintAgent();
  const printing = s?.devices.some((d) => d.online && d.print && !d.uninstallPending) ?? false;

  return (
    <SettingsCard
      title="Kasa yazıcı programı"
      description="Kasa bilgisayarında çalışır; fişleri basar, yeni Trendyol siparişlerini kabul eder ve ses çalar."
    >
      <StatusLine
        tone={online ? "ok" : s?.devices.length ? "bad" : "idle"}
        onRefresh={() => void load()}
        refreshing={loading}
      >
        {!s
          ? "Kontrol ediliyor…"
          : s.devices.length === 0
            ? "Henüz hiçbir bilgisayara kurulmadı."
            : online === 0
              ? "Açık bilgisayar yok: fiş basılmıyor, sipariş kabul edilmiyor."
              : `${online} bilgisayar açık · ${printing ? "fiş basılıyor" : "fiş basan bilgisayar yok"} · Trendyol otomatik kabul ${s.autoAccept ? "açık" : "kapalı"
              }`}
      </StatusLine>

      {/* Kurulum dosyası indirildi ama hiçbir bilgisayardan sinyal gelmedi. */}
      {s && s.devices.length === 0 && s.installerAt && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <p className="font-medium">
            Kurulum dosyası indirildi ({formatAgo(s.installerAt)}) ama henüz hiçbir bilgisayar bağlanmadı.
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            <li>Dosyayı fiş yazıcısının bağlı olduğu bilgisayarda yeniden indirip çalıştırın.</li>
            <li>Pencerede “HATA” yazıyorsa altındaki açıklamayı izleyin.</li>
            <li>
              Antivirüs engellemiş olabilir: Windows Güvenliği → Virüs ve tehdit koruması → Koruma
              geçmişi’nden “İzin ver” deyin.
            </li>
          </ul>
        </div>
      )}

      {/* Bilgisayarlar */}
      {s && s.devices.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">
            Kurulu bilgisayarlar ({s.devices.length})
          </p>
          <ul className="space-y-2">
            {s.devices.map((d) => (
              <DeviceRow key={d.deviceId} d={d} busy={busy} run={run} />
            ))}
          </ul>
          {s.devices.filter((d) => d.print && !d.uninstallPending).length > 1 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Birden çok bilgisayar fiş basıyorsa her fiş yalnız birinden çıkar (hangisi önce alırsa).
            </p>
          )}
        </div>
      )}

      {s && (
        <Details
          title={s.devices.length ? "Başka bilgisayara kur" : "Programı kur"}
          open={s.devices.length === 0}
        >
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
            {STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <Button asChild variant={s.devices.length ? "outline" : "default"}>
            <a href="/api/print-agent/installer" download>
              <Download className="h-4 w-4" />
              Kurulum dosyasını indir
            </a>
          </Button>
          <p className="text-xs text-muted-foreground">
            Dosya bu siteye bağlanma anahtarını içerir; kasa dışında kimseyle paylaşmayın.
          </p>
        </Details>
      )}

      {s && s.recent.length > 0 && (
        <Details title="Son işler">
          <ul className="space-y-1.5">
            {s.recent.map((j) => (
              <JobRow key={j.id} j={j} />
            ))}
          </ul>
        </Details>
      )}

      <PrintAgentLog />
    </SettingsCard>
  );
}
