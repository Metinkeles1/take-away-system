import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const STEPS = [
  "Google Ads → Araçlar → Toplu işlemler → Komut Dosyaları sayfasını açın.",
  "\"Köprü\" adlı script'i açın (yoksa + ile yeni oluşturun), içindekini silip yeni köprü dosyasını yapıştırın ve kaydedin.",
  "\"Yetkilendir\" çıkarsa izin verin, sonra \"Çalıştır\"a basın (\"Önizle\" değil).",
  "Listede \"Sıklık\" sütununu \"Saatlik\" yapın. Bu ekran birkaç dakikada dolar.",
];

export function SetupDialog({
  open,
  onOpenChange,
  isUpgrade,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isUpgrade: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isUpgrade ? "Köprüyü yenileyin" : "Google Ads köprüsünü kurun"}</DialogTitle>
          <DialogDescription>
            {isUpgrade
              ? "Eski köprü sadece rakam gönderiyor. Yenisi kampanya durumunu da gösterir ve buradan verdiğiniz talimatları uygular."
              : "Köprü, Google Ads hesabınızda saatte bir çalışan küçük ve ücretsiz bir script'tir."}
          </DialogDescription>
        </DialogHeader>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          {STEPS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
