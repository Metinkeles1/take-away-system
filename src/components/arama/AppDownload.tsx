"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Download, Trash2, Upload } from "lucide-react";
import { Details } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { removeAramaApk, uploadAramaApk } from "@/lib/arama/actions";
import type { AramaApp } from "@/lib/arama/types";

const MAX_BYTES = 4 * 1024 * 1024;

const kb = (n: number) => `${Math.max(1, Math.round(n / 1024)).toLocaleString("tr-TR")} KB`;
const day = (iso: string) =>
  new Date(iso).toLocaleString("tr-TR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

// Android uygulaması: indir, yeni sürüm yükle, kaldır.
export function AppDownload({ app, onChanged }: { app: AramaApp | null; onChanged: () => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<{ error?: string } | void>, done: string) => {
    setBusy(true);
    try {
      const res = await work();
      if (res?.error) toast.error(res.error);
      else toast.success(done);
      await onChanged();
    } catch {
      toast.error("Yapılamadı, tekrar deneyin");
    } finally {
      setBusy(false);
    }
  };

  const upload = (file: File) => {
    if (file.size > MAX_BYTES) return void toast.error("Dosya 4 MB'tan büyük");
    const body = new FormData();
    body.append("file", file);
    void run(() => uploadAramaApk(body), "Uygulama yüklendi");
  };

  const remove = () => {
    if (window.confirm("Uygulama panelden kaldırılsın mı? Kurulu telefonlar etkilenmez.")) {
      void run(removeAramaApk, "Uygulama kaldırıldı");
    }
  };

  return (
    <div>
      <p className="font-medium">Android uygulaması</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {app
          ? `${day(app.uploadedAt)} tarihinde yüklendi, ${kb(app.size)}`
          : "Henüz yüklenmedi. APK dosyasını seçince indirme düğmesi çıkar."}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {app && (
          <Button asChild>
            <a href="/api/arama/apk" download="arama-yakalayici.apk">
              <Download className="h-4 w-4" />
              Uygulamayı indir
            </a>
          </Button>
        )}
        <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          <Upload className="h-4 w-4" />
          {busy ? "Bekleyin…" : app ? "Yeni sürüm yükle" : "APK yükle"}
        </Button>
        {app && (
          <Button variant="ghost" size="icon" aria-label="Uygulamayı kaldır" disabled={busy} onClick={remove}>
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept=".apk,application/vnd.android.package-archive"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // aynı dosya yeniden seçilebilsin
          if (file) upload(file);
        }}
      />
      {app && (
        <div className="mt-3">
          <Details title="Telefona kurulum">
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>Bu sayfayı Android telefonda açıp “Uygulamayı indir”e basın.</li>
              <li>İnen dosyayı açın. “Bilinmeyen kaynak” uyarısında izin verin.</li>
              <li>Aşağıdan “Telefon bağla” deyip çıkan kodu uygulamaya yazın.</li>
            </ol>
          </Details>
        </div>
      )}
    </div>
  );
}
