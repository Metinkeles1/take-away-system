# Salon POS bağlantısı (konak-kebap-pos)

Masa adisyon sistemi (ayrı proje), mutfak istasyon fişlerini bu panelin yazdırma
hattından bastırır. Ayar tek yerde: **Ayarlar → İstasyonlar**.

## Dosyalar

| Dosya | Ne yapar | Paket sistemine bağlı mı |
|---|---|---|
| `contract.ts` | İki tarafın konuştuğu veri şekli + gövde doğrulama | Hayır |
| `ticket.ts` | Fiş düzeni | Yalnız `ReceiptLine` tipi |
| `auth.ts` | Token kontrolü, aç/kapa | Hayır |
| `bridge.ts` | İstasyon ayarını okur, fişi kuyruğa koyar | **Evet: tek köprü** |
| `src/app/api/pos/*` | HTTP uçları | `lib/pos` üzerinden |

Paket tarafı bu klasörü hiç import etmez.

## Bağlantı noktaları

1. `GET /api/pos/istasyonlar`: POS hangi ürünün hangi istasyona gittiğini öğrenir.
2. `POST /api/pos/fis`: POS fişleri gönderir.
3. `GET /api/products`: POS menüyü senkronlar (genel uç, POS'a özel değil).
4. Env: `POS_YAZICI_TOKEN` (iki projede aynı değer).

## Bağı koparmak

- **Geçici:** Vercel'den `POS_YAZICI_TOKEN`'ı sil → uçlar 404 döner.
- **Kalıcı:** `src/lib/pos/` ve `src/app/api/pos/` klasörlerini sil, env'i kaldır.
  Başka hiçbir dosyaya dokunmak gerekmez.
- **POS'u bağımsız yapmak:** `contract.ts` + `ticket.ts`'i POS'a taşı,
  `bridge.ts`'in yerine POS'un kendi yazıcı/ayar katmanını yaz.
