"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import {
  addCourier,
  deleteCourier,
  getCouriers,
  renameCourier,
  setCourierActive,
  type Courier,
} from "@/actions/couriers";
import {
  getCourierCallEnabled,
  getMultiCourierMode,
  setCourierCallEnabled,
  setMultiCourierMode,
} from "@/actions/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { CashAlertCard } from "./CashAlertCard";
import { SettingsCard, SettingsRow, Switch } from "./ui";

export function CouriersSection() {
  return (
    <>
      <CourierListCard />
      <CourierModesCard />
      <CashAlertCard />
    </>
  );
}

function CourierListCard() {
  const [couriers, setCouriers] = useState<Courier[] | null>(null);
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    () =>
      getCouriers()
        .then(setCouriers)
        .catch(() => toast.error("Kuryeler okunamadı")),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async () => {
    const name = newName.trim();
    if (name.length < 2) return;
    setAdding(true);
    const res = await addCourier(name);
    setAdding(false);
    if (res.ok) {
      setNewName("");
      toast.success(`${name} eklendi`);
      void load();
    } else {
      toast.error(res.error ?? "Eklenemedi");
    }
  };

  const handleRename = async (c: Courier) => {
    const name = editing?.name.trim() ?? "";
    if (name.length < 2 || name === c.name) {
      setEditing(null);
      return;
    }
    setBusyId(c.id);
    const res = await renameCourier(c.id, name);
    setBusyId(null);
    setEditing(null);
    if (res.ok) {
      toast.success("Güncellendi");
      void load();
    } else {
      toast.error(res.error ?? "Güncellenemedi");
    }
  };

  const handleToggleActive = async (c: Courier) => {
    setBusyId(c.id);
    // Optimistic
    setCouriers((prev) => prev?.map((x) => (x.id === c.id ? { ...x, active: !x.active } : x)) ?? prev);
    const res = await setCourierActive(c.id, !c.active);
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error ?? "Güncellenemedi");
      void load();
    }
  };

  const handleDelete = async (c: Courier) => {
    if (
      !confirm(
        `${c.name} silinsin mi?\n\nGeçmiş siparişlerdeki adı kalır. Geçici olarak listeden çıkarmak için anahtarı kapatmanız yeterli.`,
      )
    )
      return;
    setBusyId(c.id);
    const res = await deleteCourier(c.id);
    setBusyId(null);
    if (res.ok) {
      toast.success(`${c.name} silindi`);
      setCouriers((prev) => prev?.filter((x) => x.id !== c.id) ?? prev);
    } else {
      toast.error(res.error ?? "Silinemedi");
    }
  };

  return (
    <SettingsCard
      title="Kurye listesi"
      description="Kurye ekranında bu isimlerden biri seçilir. Kapalı olanlar listede çıkmaz."
    >
      {!couriers ? (
        <div className="flex justify-center py-4 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : couriers.length === 0 ? (
        <p className="text-muted-foreground">Henüz kurye yok. İlk kuryeyi aşağıdan ekleyin.</p>
      ) : (
        <ul className="divide-y">
          {couriers.map((c) => {
            const busy = busyId === c.id;
            if (editing?.id === c.id) {
              return (
                <li key={c.id} className="flex items-center gap-1 py-2">
                  <Input
                    autoFocus
                    aria-label="Kurye adı"
                    value={editing.name}
                    onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleRename(c);
                      if (e.key === "Escape") setEditing(null);
                    }}
                    maxLength={30}
                    className="flex-1"
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-emerald-600"
                    aria-label="Adı kaydet"
                    disabled={busy}
                    onClick={() => void handleRename(c)}
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  </Button>
                  <Button size="icon" variant="ghost" aria-label="Vazgeç" onClick={() => setEditing(null)}>
                    <X className="h-4 w-4" />
                  </Button>
                </li>
              );
            }
            return (
              <li key={c.id} className="flex items-center gap-1 py-2">
                <span className={cn("min-w-0 flex-1 truncate font-medium", !c.active && "text-muted-foreground")}>
                  {c.name}
                  {!c.active && <span className="ml-2 text-xs font-normal">Kapalı</span>}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="text-muted-foreground"
                  aria-label={`${c.name} adını değiştir`}
                  title="Adını değiştir"
                  onClick={() => setEditing({ id: c.id, name: c.name })}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="mr-2 text-muted-foreground hover:text-rose-600"
                  aria-label={`${c.name} sil`}
                  title="Sil"
                  disabled={busy}
                  onClick={() => void handleDelete(c)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
                <Switch on={c.active} busy={busy} label={`${c.name} aktif`} onToggle={() => void handleToggleActive(c)} />
              </li>
            );
          })}
        </ul>
      )}

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void handleAdd();
        }}
      >
        <Input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Yeni kurye adı"
          aria-label="Yeni kurye adı"
          maxLength={30}
        />
        <Button type="submit" disabled={adding || newName.trim().length < 2}>
          {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Ekle
        </Button>
      </form>
    </SettingsCard>
  );
}

function CourierModesCard() {
  const [modes, setModes] = useState<{ multi: boolean; call: boolean } | null>(null);
  const [busy, setBusy] = useState<"multi" | "call" | null>(null);

  useEffect(() => {
    void Promise.all([getMultiCourierMode(), getCourierCallEnabled()])
      .then(([multi, call]) => setModes({ multi, call }))
      .catch(() => toast.error("Kurye ayarları okunamadı"));
  }, []);

  const toggle = async (key: "multi" | "call", okOn: string, okOff: string) => {
    if (!modes) return;
    const next = !modes[key];
    const put = (v: boolean) => setModes((m) => m && { ...m, [key]: v });
    put(next); // optimistic
    setBusy(key);
    const res = await (key === "multi" ? setMultiCourierMode(next) : setCourierCallEnabled(next));
    setBusy(null);
    if (res.ok) {
      toast.success(next ? okOn : okOff);
    } else {
      put(!next); // geri al
      toast.error(res.error ?? "Ayar kaydedilemedi");
    }
  };

  return (
    <SettingsCard title="Çalışma şekli">
      <SettingsRow
        title="Çoklu kurye modu"
        description={
          modes?.multi
            ? "Kuryeler paket üstlenir, herkes kendi paketlerini görür."
            : "Tek kurye akışı: tüm paketler doğrudan teslimat ekranında."
        }
        action={
          <Switch
            on={modes?.multi ?? false}
            busy={!modes || busy === "multi"}
            label="Çoklu kurye modu"
            onToggle={() => void toggle("multi", "Çoklu kurye modu açıldı", "Tek kurye moduna geçildi")}
          />
        }
      />
      <div className="border-t pt-4">
        <SettingsRow
          title="Kurye çağır bildirimi"
          description="Panelde “Kurye çağır” butonu çıkar, basınca kuryenin telefonu titrer."
          action={
            <Switch
              on={modes?.call ?? false}
              busy={!modes || busy === "call"}
              label="Kurye çağır bildirimi"
              onToggle={() => void toggle("call", "Kurye çağır açıldı", "Kurye çağır kapatıldı")}
            />
          }
        />
      </div>
    </SettingsCard>
  );
}
