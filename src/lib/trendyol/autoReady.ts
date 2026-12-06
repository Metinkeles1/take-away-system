// Hazırlık süresi dolan Trendyol paketini otomatik "Hazırlandı" (invoiced) yapar.
// Kurye "Yola çıktım"a basmayı unutunca paket Trendyol'da "Hazırlanıyor"da
// takılı kalıyordu; kabulde verilen süre (preparationTime, dk) dolduysa
// hazır sayılır. Yalnız kendi kuryemizle giden (STORE) paketler — GO paketini
// Trendyol kuryesi alır, ona dokunulmaz.
//
// Süre, paketin kabul edildiği andan sayılır: Picking'deki paketin son
// değişikliği kabul anıdır (packageModificationDate); yoksa oluşturma anı.
// Çağrı başarısız olursa bir sonraki turda yeniden denenir; çok eski
// (takılı) paketler için sonsuza dek denememek adına üst sınır var.

import {
  markTrendyolPackageInvoiced,
  type TrendyolPackage,
} from "@/lib/integrations/trendyol/client";

const MAX_OVERDUE_MS = 6 * 60 * 60_000;
// Kasa programı ~8 sn'de bir sorar: reddedilen paket her turda yeniden
// denenmesin. Sunucu örneği başına bellekte tutulur (kalıcı olması gerekmez).
const RETRY_MS = 2 * 60_000;
const lastTry = new Map<string, number>();

export async function autoMarkReadyTrendyolPackages(
  packages: TrendyolPackage[],
  now = Date.now(),
): Promise<string[]> {
  const due = packages.filter((p) => {
    if (p.packageStatus !== "Picking" || p.deliveryType !== "STORE") return false;
    if (!(p.preparationTime > 0)) return false;
    const start = Math.max(p.packageModificationDate || 0, p.packageCreationDate || 0);
    const readyAt = start + p.preparationTime * 60_000;
    if (now < readyAt || now - readyAt >= MAX_OVERDUE_MS) return false;
    return now - (lastTry.get(p.id) ?? 0) >= RETRY_MS;
  });

  for (const [id, at] of lastTry) if (now - at > MAX_OVERDUE_MS) lastTry.delete(id);

  const done: string[] = [];
  for (const p of due) {
    lastTry.set(p.id, now);
    try {
      const r = await markTrendyolPackageInvoiced(p.id);
      if (r.ok) done.push(p.id);
      else console.warn("[trendyol auto-ready]", p.id, r.status, r.error);
    } catch (err) {
      console.warn("[trendyol auto-ready]", p.id, err);
    }
  }
  return done;
}
