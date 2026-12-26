"use client";

import { useEffect, useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { toast } from "sonner";

import {
  getMonthlyTarget,
  getShopIban,
  getShopLocation,
  setMonthlyTarget,
  setShopIban,
  setShopLocation,
} from "@/actions/settings";
import { LocationPicker, type LatLng } from "@/components/kurye/LocationPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SettingsCard } from "./ui";

// Dükkan konumu hiç ayarlı değilken haritanın ortalanacağı nokta (env ile bölgeye
// göre ayarlanabilir; varsayılan İstanbul). Kurye sayfasıyla aynı varsayılan.
const DEFAULT_MAP_CENTER: LatLng = {
  lat: Number(process.env.NEXT_PUBLIC_DEFAULT_LAT) || 41.0082,
  lng: Number(process.env.NEXT_PUBLIC_DEFAULT_LNG) || 28.9784,
};

// Dükkan bilgileri: konum (kuryede uzaklık), tahsilat IBAN'ı, aylık ciro hedefi.
export function ShopSection() {
  const [loading, setLoading] = useState(true);
  const [loc, setLoc] = useState<LatLng | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [ibanName, setIbanName] = useState("");
  const [ibanNumber, setIbanNumber] = useState("");
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState<"loc" | "iban" | "target" | null>(null);

  useEffect(() => {
    void Promise.all([getShopLocation(), getShopIban(), getMonthlyTarget()])
      .then(([shop, iban, tgt]) => {
        setLoc(shop);
        if (iban) {
          setIbanName(iban.name);
          setIbanNumber(iban.iban);
        }
        if (tgt > 0) setTarget(String(tgt));
        setLoading(false);
      })
      // Okunamadıysa alanlar kilitli kalır: boş form kayıtlı bilginin üstüne yazılmasın.
      .catch(() => toast.error("Dükkan bilgileri okunamadı, sayfayı yenileyin"));
  }, []);

  const save = async (
    key: "loc" | "iban" | "target",
    fn: () => Promise<{ ok: boolean; error?: string }>,
    okText: string,
  ) => {
    setSaving(key);
    const res = await fn().catch((): { ok: boolean; error?: string } => ({ ok: false }));
    setSaving(null);
    if (res.ok) toast.success(okText);
    else toast.error(res.error ?? "Kaydedilemedi");
    return res.ok;
  };

  const saveTarget = () => {
    const value = Number(target);
    return save("target", () => setMonthlyTarget(value), value > 0 ? "Aylık hedef kaydedildi" : "Hedef kaldırıldı");
  };

  return (
    <>
      <SettingsCard
        title="Dükkan konumu"
        description={
          loading
            ? "Yükleniyor…"
            : loc
              ? "Ayarlı. Kurye ekranında müşteriye uzaklık gösterilir."
              : "Ayarlı değil. İşaretlerseniz kurye ekranında müşteriye uzaklık görünür."
        }
        action={
          <Button variant={loc ? "outline" : "default"} disabled={loading} onClick={() => setPickerOpen(true)}>
            <MapPin className="h-4 w-4" />
            {loc ? "Düzelt" : "İşaretle"}
          </Button>
        }
      />

      <SettingsCard
        title="Tahsilat IBAN'ı"
        description="Kurye “IBAN” ödeme seçince müşteriye gösterilir veya WhatsApp ile gönderilir."
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save("iban", () => setShopIban({ name: ibanName, iban: ibanNumber }), "IBAN kaydedildi");
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="iban-name">Ad soyad / ünvan</Label>
            <Input
              id="iban-name"
              value={ibanName}
              onChange={(e) => setIbanName(e.target.value)}
              maxLength={60}
              disabled={loading}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="iban-number">IBAN</Label>
            <Input
              id="iban-number"
              value={ibanNumber}
              onChange={(e) => setIbanNumber(e.target.value.toUpperCase())}
              placeholder="TR00 0000 0000 0000 0000 0000 00"
              maxLength={34}
              disabled={loading}
              className="font-mono"
            />
          </div>
          <Button type="submit" disabled={saving === "iban" || loading || ibanName.trim().length < 2}>
            {saving === "iban" && <Loader2 className="h-4 w-4 animate-spin" />}
            Kaydet
          </Button>
        </form>
      </SettingsCard>

      <SettingsCard
        title="Aylık ciro hedefi"
        description="“Bu Ay” görünümünde ilerleme çubuğu olarak çıkar. Boş bırakırsanız gizlenir."
      >
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void saveTarget();
          }}
        >
          <div className="min-w-0 flex-1 space-y-1 sm:max-w-56">
            <Label htmlFor="monthly-target">Hedef (TL)</Label>
            <Input
              id="monthly-target"
              inputMode="numeric"
              value={target}
              onChange={(e) => setTarget(e.target.value.replace(/[^\d]/g, ""))}
              placeholder="Örn. 150000"
              maxLength={9}
              disabled={loading}
              className="font-mono"
            />
          </div>
          <Button type="submit" disabled={saving === "target" || loading}>
            {saving === "target" && <Loader2 className="h-4 w-4 animate-spin" />}
            Kaydet
          </Button>
        </form>
      </SettingsCard>

      {/* Dükkan konumunu haritada işaretle (kuryeyle aynı seçici) */}
      <LocationPicker
        open={pickerOpen}
        center={loc ?? DEFAULT_MAP_CENTER}
        addressLabel="Dükkan konumu"
        saving={saving === "loc"}
        onConfirm={async (geo) => {
          const ok = await save("loc", () => setShopLocation({ lat: geo.lat, lng: geo.lng }), "Dükkan konumu kaydedildi");
          if (!ok) return;
          setLoc(geo);
          setPickerOpen(false);
        }}
        onCancel={() => setPickerOpen(false)}
      />
    </>
  );
}
