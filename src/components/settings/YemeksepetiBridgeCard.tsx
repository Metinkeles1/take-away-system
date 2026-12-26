"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";

import {
  getYemeksepetiBridgeStatus,
  type YemeksepetiBridgeStatus,
} from "@/actions/yemeksepeti";
import { Button } from "@/components/ui/button";
import { Details, SettingsCard, StatusLine } from "./ui";
import { YemeksepetiDispatchLogs } from "./YemeksepetiDispatchLogs";

function formatAgo(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "az önce";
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
  "Zip'i kasa bilgisayarında kalıcı bir klasöre çıkarın (ör. C:\\YemeksepetiKopru).",
  "Chrome'da chrome://extensions → sağ üstte Geliştirici modu'nu açın.",
  "Paketlenmemiş öğe yükle → zip'ten çıkan \"yemeksepeti-kopru\" klasörünü seçin.",
  "Yemeksepeti paneline girip sayfayı yenileyin (F5). Sekme açık kalsın; arkada durabilir.",
];

// Yemeksepeti partner panelini okuyan Chrome eklentisi — indirme + durum.
// İndirilen pakette bu sitenin adresi ve bağlantı anahtarı hazır gelir.
export function YemeksepetiBridgeCard() {
  const [status, setStatus] = useState<YemeksepetiBridgeStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  // Sunucu eylemi istek düzeyinde düşerse (eski sekme/yeni deploy, ağ) eskiden
  // status null kalıyordu → yazı sonsuza dek "Kontrol ediliyor…", buton kilitli.
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await getYemeksepetiBridgeStatus());
      setFailed(false);
    } catch (err) {
      console.warn("[yemeksepeti status]", err);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // İndirme yalnız anahtarın tanımsız olduğu KESİN bilindiğinde kilitlenir;
  // durum alınamadıysa indirme yine denenir (rota kendi kontrolünü yapar).
  const blocked = status?.configured === false;

  const statusText = !status
    ? failed
      ? "Durum alınamadı. Sayfayı yenileyin (Ctrl+F5); eklentiyi yine de indirebilirsiniz."
      : "Kontrol ediliyor…"
    : !status.configured
      ? "Sunucuda bağlantı anahtarı tanımlı değil (YEMEKSEPETI_INGEST_TOKEN)."
      : status.lastDataAt
        ? [
            status.alert?.kind === "offline"
              ? `Eklentiden haber yok (son sinyal ${formatAgo(status.alert.since)})`
              : status.alert
                ? `Sipariş listesi alınamıyor (son ${formatAgo(status.alert.since)})`
                : status.heartbeat && "Eklenti çalışıyor",
            `son veri ${formatAgo(status.lastDataAt)}`,
            `${status.orderCount} sipariş kayıtlı`,
            status.heartbeat?.version && `sürüm ${status.heartbeat.version}`,
          ]
            .filter(Boolean)
            .join(" · ")
        : "Henüz veri gelmedi.";

  return (
    <>
      <SettingsCard
        title="Yemeksepeti Köprüsü"
        description="Kasadaki bilgisayarda Yemeksepeti paneli açıkken siparişleri buraya aktaran Chrome eklentisi."
      >
        <div className="space-y-2">
          <StatusLine
            tone={status?.alert ? "bad" : status?.lastDataAt ? "ok" : "idle"}
            onRefresh={() => void load()}
            refreshing={loading}
          >
            {statusText}
          </StatusLine>
          {status?.configured && <BillingLine report={status.billing} />}
        </div>

        <Details title="Eklentiyi kur veya güncelle" open={status?.configured === true && !status.lastDataAt}>
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
            {STEPS.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <Button asChild disabled={blocked}>
            <a
              href="/api/yemeksepeti/extension"
              download
              aria-disabled={blocked}
              onClick={(e) => {
                if (blocked) e.preventDefault();
              }}
            >
              {loading && !status ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              Eklentiyi indir
            </a>
          </Button>
          <p className="text-xs text-muted-foreground">
            Paket bağlantı anahtarını içerir; kasa dışında kimseyle paylaşmayın.
          </p>
        </Details>
      </SettingsCard>

      <YemeksepetiDispatchLogs />
    </>
  );
}

// Hakediş (kesinti / eline kalan) otomatik çekme durumu — eklenti v0.8 raporu.
function BillingLine({ report }: { report: YemeksepetiBridgeStatus["billing"] }) {
  const learned = report?.learned;
  const ok = !!learned?.detail && !report?.details?.error;
  const text = !report
    ? "Hakediş çekme: eklenti v0.8 henüz rapor göndermedi. Eklentiyi yeniden indirip kurun."
    : !learned?.detail
      ? "Hakediş çekme: panelde Geçmiş Siparişler'den bir siparişin detayını bir kez açın; eklenti sorguyu öğrensin."
      : report.details?.error
        ? `Hakediş çekme sorunlu (${formatAgo(report.at)}): ${report.details.error}`
        : `Hakediş çekme çalışıyor · son tur ${formatAgo(report.at)}${report.details ? ` · ${report.details.ok} sipariş güncellendi` : ""
        }`;
  return <StatusLine tone={ok ? "ok" : "warn"}>{text}</StatusLine>;
}
