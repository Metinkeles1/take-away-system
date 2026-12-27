# Arama Yakalayıcı

Android telefon çalınca arayan numara panele gelir, müşteri kartı çıkar,
"Sipariş al" sipariş formunu doldurur. Aç/kapa: **Ayarlar → Arama Yakalayıcı**
(varsayılan kapalı).

## Parçalar

| Yer | Ne yapar | Panele bağlı mı |
|---|---|---|
| `extensions/arama-yakalayici/` | Android uygulaması, `node derle.mjs` ile APK | Hayır, yalnız iki HTTP ucu |
| `src/app/api/arama/*` | Eşleştirme ve gelen arama uçları | Hayır |
| `src/lib/arama/` | Kayıt, eşleştirme, anlık işaret | Yalnız `bridge.ts` (müşteri/sipariş **okur**) |
| `src/components/arama/` | Kart, form doldurma, ayar | Yalnız `fillOrder.ts` (sipariş formuna yazar) |

Kendi koleksiyonları: `arama_ayar`, `arama_cihaz`, `arama_kayit` (30 günde silinir),
`arama_apk`.
Panelin hiçbir koleksiyonuna alan eklenmez. Özellik ilk kez açılana kadar bunlar oluşmaz.

## Uygulamayı dağıtmak

Ayarlar → Arama Yakalayıcı → **Android uygulaması**: APK yüklenir, telefondan
indirilir, yenisiyle değiştirilir veya kaldırılır. Dosya `arama_apk`
koleksiyonunda durur, `GET /api/arama/apk` ile iner (özellik kapalıyken 404).

İlk yüklenen APK'nın imzası sabitlenir; başka anahtarla imzalanan dosya
reddedilir (`src/lib/arama/apk.ts`). İmza anahtarı kaybolur da yenisiyle
devam edilecekse `arama_apk` koleksiyonu elle silinir.

## Sipariş girilirken arama gelirse

- Form doluyken büyük kart çıkmaz, formu kapatmayan ince "Sırada" şeridi çıkar.
  Sıradaki arama kapatılana kadar durur (en fazla 12 saat); form boşalınca karta döner.
- **Beklet, yeni sipariş aç:** yarım sipariş bu cihazda (localStorage) saklanır,
  "Bekleyen" şeridinden geri dönülür. Dönerken formda başka sipariş varsa o bekletilir.
- **Bu siparişin müşterisi:** arayan, girilmekte olan siparişe yazılır; sepet kalır.
- Sipariş kaydedilirken ikisi de engellenir, yoksa aynı sipariş iki kez kaydolabilir.

## Panelin bu modülü çağırdığı üç yer

1. `src/components/layout/AppShell.tsx`: `<IncomingCallCards />`
2. `src/app/orders/new/page.tsx`: `<CallPrefill />`
3. `src/app/settings/page.tsx`: `<AramaSettingsCard />` (“Telefon ve rehber” bölümü)

Ayrıca `src/store/orderStore.ts` içindeki `hasPendingOrderSave` yalnız bu modül içindir.

## Bağı koparmak

- **Geçici:** Ayarlar'dan kapat. Uçlar 404 döner, kart çıkmaz, sorgu atılmaz.
- **Kalıcı:** Yukarıdaki üç satırı, import'larını ve `hasPendingOrderSave`i sil; `src/lib/arama`,
  `src/components/arama`, `src/app/api/arama`, `extensions/arama-yakalayici`
  klasörlerini sil. İstenirse dört koleksiyon da silinir. Siparişler etkilenmez.
- **Ayrı ürün yapmak:** Android klasörünü olduğu gibi taşı. Yeni panel iki HTTP
  ucunu karşılasın; `bridge.ts` ve `fillOrder.ts` o panele göre yeniden yazılır.

## Sınırlar

- WhatsApp aramaları ve gizli numaralar gelmez. iPhone desteklenmez.
- Arayan tanıma görevi tek uygulamadadır: Truecaller gibi bir uygulama varsa yerini alır.
- Cevaplandı/cevapsız bilgisi tutulmaz, yalnız "telefon çaldı" bilinir.
