"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useReactToPrint } from "react-to-print";
import { toast } from "sonner";
import { Check, Loader2, Minus, Plus, Printer, RefreshCw, Star } from "lucide-react";

import { getFeedbackSlipPage, saveFeedbackSlip, type FeedbackSlipPage } from "@/actions/feedbackSlip";
import { Segmented } from "@/components/dashboard/komuta/KomutaUI";
import { FEEDBACK_PRINT_STYLE, FeedbackSlip } from "@/components/feedback/FeedbackSlip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MAX_FEEDBACK_COPIES, type FeedbackSlipConfig, type FeedbackSlipType } from "@/lib/feedbackSlip";

// Değerlendirme fişi: siparişten bağımsız, istenildiği an istenildiği kadar
// basılıp paketlere konur. Tarayıcıdan basılır: yazıcı bağlı her bilgisayardan
// çalışır, kasadaki yazıcı programıyla ilgisi yoktur.

const QUICK = [1, 5, 10, 20];

const clampCount = (n: number) => Math.min(MAX_FEEDBACK_COPIES, Math.max(1, Math.floor(n) || 1));

export default function FeedbackSlipPageView() {
  const [page, setPage] = useState<FeedbackSlipPage | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [cfg, setCfg] = useState<FeedbackSlipConfig | null>(null);
  const [saved, setSaved] = useState("");
  const [type, setType] = useState<FeedbackSlipType>("app");
  const [shopName, setShopName] = useState("");
  const [count, setCount] = useState("5");
  const [busy, setBusy] = useState<"save" | "print" | null>(null);
  const printRef = useRef<HTMLDivElement>(null);
  const openPrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: "Degerlendirme-Fisi",
    pageStyle: FEEDBACK_PRINT_STYLE,
  });

  const load = useCallback(async () => {
    try {
      const p = await getFeedbackSlipPage();
      setLoadError(false);
      setPage(p);
      setCfg(p.config);
      setSaved(JSON.stringify(p.config));
      setShopName(p.config.shopName || p.shopNames[0] || "");
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ilk yükleme, durum yanıt gelince değişir
    void load();
  }, [load]);

  if (!page || !cfg) {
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
  const set = (patch: Partial<FeedbackSlipConfig>) => setCfg((c) => (c ? { ...c, ...patch } : c));
  const copies = clampCount(Number(count));
  const needsGoogle = type === "google" && !cfg.googleUrl.trim();

  const save = async (): Promise<boolean> => {
    const res = await saveFeedbackSlip(cfg).catch(() => ({ ok: false, error: "Bağlantı hatası" }));
    if (!res.ok) {
      toast.error(res.error ?? "Kaydedilemedi");
      return false;
    }
    setSaved(JSON.stringify(cfg));
    return true;
  };

  const handleSave = async () => {
    setBusy("save");
    if (await save()) toast.success("Fiş kaydedildi");
    setBusy(null);
  };

  const handlePrint = async () => {
    setBusy("print");
    // Yazılar bir dahaki sefere de dursun: değişiklik varsa önce kaydet.
    if (!dirty || (await save())) openPrint();
    setBusy(null);
  };

  const titleKey = type === "app" ? "appTitle" : "googleTitle";
  const textKey = type === "app" ? "appText" : "googleText";

  return (
    <main className="h-full overflow-y-auto px-4 pt-4 pb-10 md:px-6 md:pt-5 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <header className="flex items-center gap-3">
          <span className="hidden size-10 items-center justify-center rounded-xl bg-yellow-100 text-yellow-700 sm:flex">
            <Star className="size-5" />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Değerlendirme Fişi</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              İstediğiniz kadar basın, paketlere koyun. Müşteriden yorum ister, sorun varsa size yazmasını sağlar.
            </p>
          </div>
        </header>

        <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <Card className="py-0">
              <CardContent className="flex flex-col gap-4 p-4">
                <div className="space-y-1.5">
                  <Label>Hangi siparişler için?</Label>
                  <div>
                    <Segmented
                      ariaLabel="Fiş çeşidi"
                      value={type}
                      onChange={setType}
                      options={[
                        { id: "app", label: "Uygulama siparişi" },
                        { id: "google", label: "Telefon / salon" },
                      ]}
                      className="h-9"
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {type === "app"
                      ? "Trendyol, Yemeksepeti, Migros: yorumu siparişi verdiği uygulamada ister."
                      : "Yorumu Google'da ister, karekod doğrudan yorum sayfasını açar."}
                  </p>
                </div>

                {page.shopNames.length > 1 && (
                  <div className="space-y-1.5">
                    <Label>Fişteki işletme adı</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {[...new Set([cfg.shopName.trim(), ...page.shopNames].filter(Boolean))].map((n) => (
                        <Button
                          key={n}
                          size="sm"
                          variant={n === shopName ? "default" : "outline"}
                          aria-pressed={n === shopName}
                          onClick={() => setShopName(n)}
                        >
                          {n}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="fb-count">Kaç tane?</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Azalt"
                        disabled={copies <= 1}
                        onClick={() => setCount(String(clampCount(copies - 1)))}
                      >
                        <Minus />
                      </Button>
                      <Input
                        id="fb-count"
                        inputMode="numeric"
                        value={count}
                        onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 2))}
                        onBlur={() => setCount(String(copies))}
                        className="w-14 text-center font-semibold"
                      />
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Artır"
                        disabled={copies >= MAX_FEEDBACK_COPIES}
                        onClick={() => setCount(String(clampCount(copies + 1)))}
                      >
                        <Plus />
                      </Button>
                    </div>
                    {QUICK.map((n) => (
                      <Button key={n} variant="ghost" size="sm" onClick={() => setCount(String(n))}>
                        {n}
                      </Button>
                    ))}
                  </div>
                </div>

                {needsGoogle && (
                  <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                    Basmadan önce aşağıya Google yorum bağlantınızı yapıştırın.
                  </p>
                )}

                <Button
                  size="lg"
                  onClick={() => void handlePrint()}
                  disabled={busy !== null || needsGoogle}
                >
                  {busy === "print" ? <Loader2 className="animate-spin" /> : <Printer />}
                  {copies} fiş bas
                </Button>

                <p className="text-xs text-muted-foreground">
                  Yazıcı bağlı herhangi bir bilgisayardan basabilirsiniz. Açılan pencerede fiş yazıcısını seçin.
                </p>
              </CardContent>
            </Card>

            <Card className="py-0">
              <CardContent className="flex flex-col gap-4 p-4">
                <h2 className="font-semibold">Fişte ne yazsın?</h2>

                <div className="space-y-1.5">
                  <Label htmlFor="fb-shop">İşletme adı</Label>
                  <Input
                    id="fb-shop"
                    value={cfg.shopName}
                    maxLength={40}
                    placeholder={page.shopNames[0] ?? "İşletmenizin adı"}
                    onChange={(e) => {
                      set({ shopName: e.target.value });
                      setShopName(e.target.value.trim() || page.shopNames[0] || "");
                    }}
                  />
                </div>

                {type === "google" && (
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
                      Google İşletme Profili &gt; Yorumlar &gt; &quot;Daha fazla yorum alın&quot; bölümünden
                      kopyalayın.
                    </p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="fb-title">Başlık</Label>
                  <Input
                    id="fb-title"
                    value={cfg[titleKey]}
                    maxLength={40}
                    onChange={(e) => set({ [titleKey]: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="fb-text">Yorum isteği</Label>
                  <Textarea
                    id="fb-text"
                    value={cfg[textKey]}
                    maxLength={300}
                    rows={3}
                    onChange={(e) => set({ [textKey]: e.target.value })}
                  />
                </div>

                <div className="flex flex-col gap-3 border-t pt-4">
                  <Label className="flex items-center gap-2">
                    <Checkbox
                      checked={cfg.complaintOn}
                      onCheckedChange={(v) => set({ complaintOn: v === true })}
                    />
                    Altına şikayet alanı ekle
                  </Label>
                  {cfg.complaintOn && (
                    <>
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
                        <p className="text-xs text-muted-foreground">
                          Girince fişe karekod eklenir, müşteri okutunca size WhatsApp&apos;tan yazar.
                        </p>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="fb-ctitle">Şikayet başlığı</Label>
                        <Input
                          id="fb-ctitle"
                          value={cfg.complaintTitle}
                          maxLength={40}
                          onChange={(e) => set({ complaintTitle: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="fb-ctext">Şikayet yazısı</Label>
                        <Textarea
                          id="fb-ctext"
                          value={cfg.complaintText}
                          maxLength={300}
                          rows={2}
                          onChange={(e) => set({ complaintText: e.target.value })}
                        />
                      </div>
                    </>
                  )}
                </div>

                <Button
                  variant="outline"
                  onClick={() => void handleSave()}
                  disabled={!dirty || busy !== null}
                >
                  {busy === "save" ? <Loader2 className="animate-spin" /> : <Check />}
                  {dirty ? "Kaydet" : "Kaydedildi"}
                </Button>
              </CardContent>
            </Card>
          </div>

          <section aria-label="Fiş önizlemesi" className="rounded-xl bg-muted/60 p-4 lg:sticky lg:top-0 lg:self-start">
            <p className="mb-3 text-center text-xs text-muted-foreground">Yazıcıdan çıkacak hali</p>
            <div className="overflow-x-auto">
              <div className="mx-auto w-fit shadow-md ring-1 ring-black/5">
                <FeedbackSlip type={type} config={cfg} shopName={shopName} />
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Basılacak kopyalar — ekranda görünmez */}
      <div className="hidden">
        <div ref={printRef}>
          {Array.from({ length: copies }, (_, i) => (
            <FeedbackSlip key={i} type={type} config={cfg} shopName={shopName} />
          ))}
        </div>
      </div>
    </main>
  );
}
