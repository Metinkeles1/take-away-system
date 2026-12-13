"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, Loader2, RefreshCw, Star } from "lucide-react";

import { getReceiptFeedback, saveReceiptFeedback } from "@/actions/feedbackSlip";
import { FeedbackBlock } from "@/components/feedback/FeedbackBlock";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { COMPLAINT_MAX, NOTE_MAX, type FeedbackConfig, type FeedbackType } from "@/lib/feedbackSlip";

// Fiş ayarları: telefon fişindeki işletme adı ve sipariş fişlerinin altına
// kendiliğinden eklenen değerlendirme alanı (nerede çıksın, ne yazsın).

// Önizleme: fişin son satırı + değerlendirme alanı (yeri anlaşılsın diye).
function ReceiptEnd({ title, on, type, config }: { title: string; on: boolean; type: FeedbackType; config: FeedbackConfig }) {
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="text-center text-xs text-muted-foreground">
        {title}
        {!on && <span className="font-medium text-amber-700"> · kapalı</span>}
      </figcaption>
      <div className={`overflow-x-auto ${on ? "" : "opacity-40"}`}>
        <div className="mx-auto bg-white px-[4mm] pt-3 pb-4 text-black shadow-md ring-1 ring-black/5" style={{ width: "72mm" }}>
          <p className="flex justify-between border-t border-black pt-1 font-mono text-base font-bold" aria-hidden>
            <span>TOPLAM</span>
            <span>450,00 TL</span>
          </p>
          <FeedbackBlock type={type} config={config} />
        </div>
      </div>
    </figure>
  );
}

const warning = "rounded-lg bg-amber-50 p-3 text-sm text-amber-800";

export default function FeedbackSettingsPage() {
  const [cfg, setCfg] = useState<FeedbackConfig | null>(null);
  const [saved, setSaved] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const c = await getReceiptFeedback();
      setLoadError(false);
      setCfg(c);
      setSaved(JSON.stringify(c));
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ilk yükleme, durum yanıt gelince değişir
    void load();
  }, [load]);

  if (!cfg) {
    return (
      <main className="grid h-full place-items-center p-6 text-sm text-muted-foreground">
        {loadError ? (
          <div className="flex flex-col items-center gap-3">
            Sayfa yüklenemedi.
            <Button variant="outline" onClick={() => void load()}>
              <RefreshCw /> Tekrar dene
            </Button>
          </div>
        ) : (
          <Loader2 className="size-5 animate-spin" />
        )}
      </main>
    );
  }

  const dirty = JSON.stringify(cfg) !== saved;
  const set = (patch: Partial<FeedbackConfig>) => setCfg((c) => (c ? { ...c, ...patch } : c));

  const save = async () => {
    setBusy(true);
    const res = await saveReceiptFeedback(cfg).catch(() => ({ ok: false, error: "Bağlantı hatası" }));
    if (res.ok) {
      setSaved(JSON.stringify(cfg));
      toast.success("Kaydedildi, yeni fişler böyle basılır");
    } else {
      toast.error(res.error ?? "Kaydedilemedi");
    }
    setBusy(false);
  };

  return (
    <main className="h-full overflow-y-auto px-4 pt-4 pb-10 md:px-6 md:pt-5 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <header className="flex items-center gap-3">
          <span className="hidden size-10 items-center justify-center rounded-xl bg-yellow-100 text-yellow-700 sm:flex">
            <Star className="size-5" />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Fiş Ayarları</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Sipariş fişinde yazan işletme adı ve fişin altındaki kısa değerlendirme notu.
            </p>
          </div>
        </header>

        <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
          <Card className="min-w-0 py-0">
            <CardContent className="flex flex-col gap-5 p-4">
              <section className="space-y-1.5">
                <Label htmlFor="fb-shop">Telefon siparişi fişindeki işletme adı</Label>
                <Input
                  id="fb-shop"
                  value={cfg.shopName}
                  maxLength={40}
                  onChange={(e) => set({ shopName: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">
                  Trendyol fişinde bunu ayarlamanız gerekmez: sipariş hangi işletmeden geldiyse onun adı basılır.
                </p>
              </section>

              <section className="flex flex-col gap-3 border-t pt-4">
                <Label className="flex items-center gap-2 font-semibold">
                  <Checkbox checked={cfg.onApp} onCheckedChange={(v) => set({ onApp: v === true })} />
                  Trendyol ve Yemeksepeti fişine puan isteği ekle
                </Label>
                {cfg.onApp && (
                  <div className="space-y-1.5">
                    <Label htmlFor="fb-app">Yorum isteği</Label>
                    <Input
                      id="fb-app"
                      value={cfg.appNote}
                      maxLength={NOTE_MAX}
                      onChange={(e) => set({ appNote: e.target.value })}
                    />
                  </div>
                )}
              </section>

              <section className="flex flex-col gap-3 border-t pt-4">
                <Label className="flex items-center gap-2 font-semibold">
                  <Checkbox checked={cfg.onPanel} onCheckedChange={(v) => set({ onPanel: v === true })} />
                  Telefon siparişi fişine yorum isteği ekle
                </Label>
                {cfg.onPanel && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="fb-note">Yorum isteği</Label>
                      <Input
                        id="fb-note"
                        value={cfg.googleNote}
                        maxLength={NOTE_MAX}
                        onChange={(e) => set({ googleNote: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="fb-google">Google yorum bağlantısı</Label>
                      <Input
                        id="fb-google"
                        type="url"
                        value={cfg.googleUrl}
                        maxLength={300}
                        placeholder="https://g.page/r/…/review"
                        onChange={(e) => set({ googleUrl: e.target.value })}
                      />
                      <p className="text-xs text-muted-foreground">
                        Google İşletme Profili &gt; Yorumlar &gt; &quot;Daha fazla yorum alın&quot; bölümünden kopyalayın.
                      </p>
                      {!cfg.googleUrl.trim() && (
                        <p className={warning}>Bağlantı girilmeden telefon fişine yorum isteği basılmaz.</p>
                      )}
                    </div>
                  </>
                )}
              </section>

              <section className="flex flex-col gap-3 border-t pt-4">
                <Label className="flex items-center gap-2 font-semibold">
                  <Checkbox checked={cfg.complaintOn} onCheckedChange={(v) => set({ complaintOn: v === true })} />
                  Şikayet satırı ekle
                </Label>
                {cfg.complaintOn && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="fb-cnote">Yazı</Label>
                        <Input
                          id="fb-cnote"
                          value={cfg.complaintNote}
                          maxLength={COMPLAINT_MAX}
                          onChange={(e) => set({ complaintNote: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="fb-wa">WhatsApp numarası</Label>
                        <Input
                          id="fb-wa"
                          type="tel"
                          value={cfg.whatsapp}
                          maxLength={20}
                          placeholder="0532 123 45 67"
                          onChange={(e) => set({ whatsapp: e.target.value })}
                        />
                      </div>
                    </div>
                    {!cfg.whatsapp.trim() && <p className={warning}>Numara girilmeden şikayet satırı basılmaz.</p>}
                  </>
                )}
              </section>

              <Button variant={dirty ? "default" : "outline"} onClick={() => void save()} disabled={!dirty || busy}>
                {busy ? <Loader2 className="animate-spin" /> : <Check />}
                {dirty ? "Kaydet" : "Kaydedildi"}
              </Button>
            </CardContent>
          </Card>

          <section
            aria-label="Fiş önizlemesi"
            className="flex flex-col gap-6 rounded-xl bg-muted/60 p-4 lg:sticky lg:top-0 lg:self-start"
          >
            <ReceiptEnd title="Trendyol ve Yemeksepeti" on={cfg.onApp} type="app" config={cfg} />
            <ReceiptEnd title="Telefon siparişi" on={cfg.onPanel} type="google" config={cfg} />
          </section>
        </div>
      </div>
    </main>
  );
}
