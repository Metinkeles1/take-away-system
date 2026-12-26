"use client";

import { updatePrintAgentSettings } from "@/actions/printAgent";
import { PREP_CHOICES } from "@/lib/printAgent/constants";
import { Choices, SettingsCard, StatusLine, Switch } from "./ui";
import { usePrintAgent } from "./usePrintAgent";

// Yeni Trendyol siparişlerini (tüm işletmeler) otomatik kabul. İşi kasadaki
// yazıcı programı tetikler; program kurulumu "Yazıcı ve mutfak" bölümünde.
export function TrendyolAutoAcceptCard() {
  const { status: s, setStatus, busy, run, online } = usePrintAgent();

  return (
    <SettingsCard
      title="Otomatik kabul"
      description="Yeni Trendyol siparişleri birkaç saniye içinde kendiliğinden kabul edilir."
      action={
        <Switch
          on={s?.autoAccept ?? false}
          busy={!s || busy === "autoAccept"}
          label="Trendyol otomatik kabul"
          onToggle={() => {
            if (!s) return;
            setStatus({ ...s, autoAccept: !s.autoAccept }); // optimistic
            void run(
              "autoAccept",
              () => updatePrintAgentSettings({ autoAccept: !s.autoAccept }),
              s.autoAccept ? "Otomatik kabul kapatıldı" : "Otomatik kabul açıldı",
            );
          }}
        />
      }
    >
      {s?.autoAccept && (
        <>
          {online === 0 && (
            <StatusLine tone="bad">
              Şu an sipariş kabul edilmiyor: yazıcı programı açık olan bilgisayar yok. Yazıcı ve mutfak
              bölümünden kontrol edin.
            </StatusLine>
          )}
          <Choices
            label="Trendyol'a bildirilen hazırlık süresi"
            value={s.prepMinutes}
            disabled={busy === "prep"}
            options={PREP_CHOICES.map((m) => ({ value: m, label: `${m} dk` }))}
            onChange={(m) => {
              setStatus({ ...s, prepMinutes: m });
              void run("prep", () => updatePrintAgentSettings({ prepMinutes: m }), `Hazırlık süresi ${m} dk`);
            }}
          />
        </>
      )}
    </SettingsCard>
  );
}
