# Reklam modülü (Google Ads)

Ekran: `/reklam`. Ayrı bir ürüne taşınabilsin diye panelden kopuk tutulur.

## Parçalar

| Yer | İş |
|---|---|
| `src/lib/ads/` | Bütün mantık |
| `src/models/Ad*.ts` | Kayıtlar: saatlik rakam, işlem dökümü (arama, yol tarifi…), hesap durumu + ayarlar, talimatlar |
| `src/app/api/ads/` | `panel` (ekran), `sync` (köprü), `ingest` (eski köprü, geçici) |
| `src/components/ads/`, `src/app/reklam/` | Ekran |
| `extensions/google-ads/kopru.js` | Google Ads hesabında saatte bir çalışan script |

## Akış

Panel reklam hesabına doğrudan dokunmaz. Verilen talimat sıraya girer; köprü saatte bir
gelir, talimatları uygular, sonucu ve güncel rakamları yazar. 24 saatte uygulanmayan talimat düşer.

## Kurallar

- Sipariş verisine **yalnız** `panelGate.ts` erişir. Taşınırken yeniden yazılacak dosya budur.
- Panelden kullanılan diğer ortaklar: `connectDB`, `lib/datetime`, `lib/utils`, `components/ui`
  ve `KomutaUI` (düğme grubu + sayı şeridi). Panelin modüle tek bağı `AppSidebar`'daki menü satırı.
- İşletmeye özel değer koda yazılmaz: ayarlar hesap kaydında, anahtar `ADS_INGEST_TOKEN`'da.
- Günlük bütçenin üst sınırı bilerek script'in içindedir; panelden aşılamaz.
- Yeni öneri eklemek: `advice.ts` içine bir blok. Öneri kendiliğinden uygulanmaz.
- Tek otomatik kural aylık sınırdır (`commands.ts` → `applyMonthlyCap`).
