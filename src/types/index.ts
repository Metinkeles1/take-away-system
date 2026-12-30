// ─── Ürün Kategorileri ───────────────────────────────────────────────
// Kategoriler Menü Yönetimi > Kategoriler'den eklenir (DB: Setting "menuCategories").
// Değer kalıcı anahtardır (ör. "kebap"); ad/emoji sonradan değişse de ürünler bağlı kalır.
export type ProductCategory = string;

export interface MenuCategory {
  value: ProductCategory;
  label: string;
  emoji: string;
}

// ─── Porsiyon ────────────────────────────────────────────────────────────────
export type PortionSize = "half" | "full" | "one_and_half";

export interface PortionOption {
  size: PortionSize;
  label: string;
  multiplier: number; // fiyat çarpanı: 0.5 | 1 | 1.5
}

export const PORTION_OPTIONS: PortionOption[] = [
  { size: "half", label: "0.5 Porsiyon", multiplier: 0.5 },
  { size: "full", label: "1 Porsiyon", multiplier: 1 },
  { size: "one_and_half", label: "1.5 Porsiyon", multiplier: 1.5 },
];

// Porsiyon destekleyen kategoriler — geçmiş kayıtlar için fallback.
// Yeni ürünlerde Product.portionable alanı kullanılır; bu liste sadece
// migration/seed sırasında varsayılan değer hesaplamak için var.
export const PORTIONABLE_CATEGORIES: ProductCategory[] = ["kebap", "pide", "durum"];

// ─── Ürün ────────────────────────────────────────────────────────────────────
export interface Product {
  id: string;
  name: string;
  price: number;
  category: ProductCategory;
  description?: string;
  available: boolean;
  image?: string; // Blob URL veya /images/products/{slug}.jpg yolu; yoksa kategori-temalı fallback SVG üretilir
  portionable?: boolean; // Porsiyon (½/1/1½) seçeneği sunulsun mu
  hiddenOptions?: string[]; // kategori seçeneklerinden bu üründe gizlenenler (seçenek id'leri)
}

// ─── Ürün Seçenekleri (kategori bazlı) ───────────────────────────────────────
// Sepette ürüne eklenen hazır istekler: "Soğansız", "Yumurtalı +30₺"…
// Kategoriye tanımlanır, Menü Yönetimi > Seçenekler ekranından düzenlenir.
export interface ItemOptionChoice {
  id: string;
  label: string;
  price: number; // birim başına ek ücret (₺); 0 = ücretsiz
}

export interface ItemOptionGroup {
  id: string;
  name: string; // "Acı", "Pişme", "İstekler"
  mode: "single" | "multi"; // single: gruptan tek seçim (Acılı/Acısız)
  options: ItemOptionChoice[];
}

export type CategoryOptions = Record<string, ItemOptionGroup[]>;

// Siparişe kopyalanan ücretli seçenek. Fiyat sipariş anındaki değerdir;
// seçenek fiyatı sonradan değişse de eski siparişin tutarı değişmez.
export interface OrderItemExtra {
  label: string;
  price: number;
}

// ─── Sipariş Kalemi ───────────────────────────────────────────────────────────
export interface OrderItem {
  product: Product;
  quantity: number;
  portion?: PortionOption; // porsiyon bilgisi (varsa)
  options?: string[]; // hızlı seçimler: "Soğansız", "Acısız"… (kategori seçenekleri)
  optionExtras?: OrderItemExtra[]; // seçilenlerden ücretli olanlar — birim fiyata eklenir
  note?: string; // satıra özel serbest not
  // İkram: müşteriye ücretsiz verilen satır (ör. 10 lahmacuna 1 lt kola).
  // Satır tutarı 0; fişte ve listede fiyat yerine "İKRAM" yazar.
  complimentary?: boolean;
  totalPrice: number;
  // Sepet satırının kimliği. Aynı ürün+porsiyon birden çok satırda olabilir
  // (biri soğansız, biri normal). DB'ye yazılmaz; okurken yeniden üretilir.
  lineId?: string;
}

// ─── Coğrafi Konum ───────────────────────────────────────────────────────────
// Kurye teslim ederken yakalanan kesin GPS koordinatı. Metin adresi geocode
// etmek yerine harita doğrudan bu noktaya pinlenir.
export interface GeoPoint {
  lat: number;
  lng: number;
  accuracy?: number; // GPS doğruluk yarıçapı (metre) — kötü/uzak pini ayırt etmek için
}

// ─── Müşteri Bilgisi ─────────────────────────────────────────────────────────
export interface CustomerInfo {
  name: string;
  phone: string;
  address: string;
  addressDetail?: string; // Daire, kat vb.
  district?: string;
  geo?: GeoPoint; // teslimatta yakalanmış kesin konum
  // Müşteri kaydındaki adresin id'si (CustomerAddress.id) — kurye pini doğru
  // adrese yazılsın diye. Sunucu doldurur; eski/Trendyol siparişlerinde yok.
  addressId?: string;
}

// ─── Ödeme Yöntemi ────────────────────────────────────────────────────────────
export type MealCardBrand =
  | "multinet"
  | "setcard"
  | "pluxee"
  | "edenred"
  | "tokenflex"
  | "metropol";

export type PaymentMethod = "cash" | "card" | "online" | "meal_card" | "iban";

// Bölünmüş ödemenin bir parçası (kapıda "300 nakit + 100 kart").
export interface PaymentPart {
  method: PaymentMethod;
  amount: number;
  mealCardBrand?: MealCardBrand;
}

export interface PaymentInfo {
  // Bölünmüş ödemede en büyük parçanın yöntemi (filtre/etiket uyumu için).
  method: PaymentMethod;
  // Doluysa (2+ parça, toplamı = sipariş toplamı) ödeme bölünmüştür; para
  // dökümleri yöntem başına bu parçalardan hesaplanır (paymentParts).
  split?: PaymentPart[];
  cashGiven?: number; // Nakit verildi
  change?: number; // Para üstü
  mealCardBrand?: MealCardBrand; // Yemek kartı markası
  ibanName?: string; // IBAN sahibi ad soyad
  ibanNumber?: string; // IBAN numarası
  prepaid?: boolean; // Trendyol: online ödenmiş (kurye tahsilat yapmaz)
}

// ─── Tahsilat Kaydı (kısmi ödeme) ─────────────────────────────────────────────
// Bir açık hesaba yapılan TEK bir tahsilat. Açık hesap parça parça ödenebilir;
// her parça farklı yöntem/tutar olabilir. payments[] bu parçaların geçmişidir,
// paidAmount toplamıdır. Hepsi toplanınca paymentStatus "paid" olur.
export interface PaymentRecord {
  amount: number; // bu tahsilatta alınan tutar
  method: PaymentMethod; // nakit / kart / yemek kartı / IBAN
  mealCardBrand?: MealCardBrand;
  at: Date; // tahsilat anı
  note?: string; // serbest not — örn. "2x döner için"
  courier?: string; // kapıda kurye aldıysa adı (boş = panelden tahsil)
  taskId?: string; // ilgili tahsilat kaydı (CollectionTask.id)
}

// ─── Sipariş Durumu ───────────────────────────────────────────────────────────
export type OrderStatus =
  | "pending" // Beklemede
  | "preparing" // Hazırlanıyor
  | "on-the-way" // Yolda
  | "delivered" // Teslim edildi
  | "cancelled"; // İptal edildi

// ─── Sipariş Kaynağı ─────────────────────────────────────────────────────────
// Manuel = panelden açılan; diğerleri 3. parti pazaryeri entegrasyonları
export type OrderSource = "manual" | "trendyol" | "getir" | "yemeksepeti" | "migros";

// ─── Tahsilat Durumu ─────────────────────────────────────────────────────────
// "paid" = ödeme alındı (varsayılan). "open" = açık hesap, ödeme sonra alınacak.
export type PaymentStatus = "paid" | "open";

// ─── Müşteri Açık Hesap Özeti ────────────────────────────────────────────────
// Bir siparişe iliştirilen, AYNI müşterinin (telefon) DİĞER ödenmemiş siparişleri.
// Kurye ve admin sipariş listesinde "bu müşterinin açık hesabı var" uyarısı için
// hesaplanır (kalıcı alan değil; okuma sırasında türetilir, siparişin kendisi hariç).
// Açık hesap dökümünde gösterilecek hafif ürün satırı (tam OrderItem değil —
// kurye fişinde sadece "ne sipariş edilmişti" görünsün diye ad/adet/tutar yeter).
export interface OpenAccountItem {
  name: string;
  quantity: number;
  totalPrice: number;
}

export interface OpenAccountRef {
  id: string;
  orderNumber: number;
  total: number;
  createdAt: Date;
  items: OpenAccountItem[];
}

export interface CustomerOpenAccounts {
  count: number;
  total: number;
  orders: OpenAccountRef[];
}

// Fişte eski açık hesap nasıl görünsün: "detail" = sipariş sipariş döküm,
// "total" = tek satır toplam + GENEL TOPLAM, "none" = fişe hiç basılmaz.
export type DebtPrintMode = "detail" | "total" | "none";

// ─── Sepet İndirimi ──────────────────────────────────────────────────────────
// "percent": ara toplamın yüzdesi (%10). "amount": sabit tutar (50 ₺).
export type DiscountType = "percent" | "amount";

// Taslakta sadece seçim tutulur; tutar ara toplamdan anlık hesaplanır.
export interface DiscountInput {
  type: DiscountType;
  value: number;
}

// Siparişe kaydedilen indirim: seçim + o anki ₺ karşılığı (amount).
// total = subtotal − amount + deliveryFee.
export interface OrderDiscount extends DiscountInput {
  amount: number;
}

// ─── Sipariş ─────────────────────────────────────────────────────────────────
export interface TrendyolAccountLabel {
  id?: string; // satıcı ID — sipariş listesindeki işletme filtresi bununla eşler
  name: string;
  color: string;
}

export interface Order {
  id: string;
  orderNumber: number;
  items: OrderItem[];
  customer: CustomerInfo;
  payment: PaymentInfo;
  status: OrderStatus;
  notes?: string;
  subtotal: number;
  discount?: OrderDiscount; // sepet indirimi (yoksa indirimsiz)
  deliveryFee: number;
  total: number;
  createdAt: Date;
  updatedAt: Date;
  // Pazaryeri entegrasyonu — manuel siparişler için boş
  source?: OrderSource;
  // Trendyol işletmesi (2+ Trendyol hesabı varken dolar) — kartta renkli etiket.
  trendyolAccount?: TrendyolAccountLabel;
  externalRef?: string; // pazaryeri paket/işlem kimliği (örn. Trendyol packageId — teslim çağrısı bununla)
  // İnsan-okur pazaryeri sipariş numarası (Trendyol string olup çok uzun/alfanümerik
  // olabildiği için number'a sığmaz). Kartta bu gösterilir; yoksa orderNumber kullanılır.
  orderCode?: string;
  // Trendyol: müşteri numarası gizli, çağrı merkezi aranır ve bu PIN tuşlanır
  // (address.pinCode). Kurye "Ara" düğmesi tel: bağlantısına ekler.
  callPin?: string;
  // Teslimatı platformun kendi kuryesi yapıyor (Migros kuryesi) — bizim kurye
  // ekranında görünmez, panelde "Migros · <kurye>" olarak durur.
  platformDelivery?: boolean;
  // Tahsilat durumu — "open" ise açık hesap (henüz ödenmedi). Varsayılan "paid".
  // Kısmi ödenen sipariş tamamı tahsil edilene kadar "open" kalır (kalan = alacak).
  paymentStatus?: PaymentStatus;
  paidAt?: Date; // açık hesabın tamamen tahsil edildiği an
  // Açık hesaba yapılan parça parça tahsilatlar ve toplamı. paidAmount yoksa 0.
  payments?: PaymentRecord[];
  paidAmount?: number; // şimdiye dek tahsil edilen toplam (kalan = total − paidAmount)
  // Siparişi teslim almayı üstlenen kurye adı. Boşsa havuzda (kimse almamış).
  courier?: string;
  // Teslim metrikleri — sipariş ilk kez "delivered" olduğunda yazılır.
  deliveredAt?: Date; // teslim anı
  deliveryDurationMin?: number; // sipariş alındığından teslime kadar toplam dakika

  // Aynı müşterinin diğer açık hesapları — okuma sırasında türetilir (kalıcı değil).
  customerOpenAccounts?: CustomerOpenAccounts;
}

// ─── Sipariş Oluşturma Taslağı ───────────────────────────────────────────────
export interface OrderDraft {
  items: OrderItem[];
  customer: Partial<CustomerInfo>;
  payment: Partial<PaymentInfo>;
  notes?: string;
  discount?: DiscountInput;
  // Seçilen kayıtlı adres (customer.addressId) değiştirildiyse: true → o adres
  // güncellenir; false/boş → değişen hâli yeni adres olarak eklenir.
  updateSavedAddress?: boolean;
}

// ─── Form Validasyon Şemaları için tipler ─────────────────────────────────────
export interface CustomerFormData {
  phone: string;
  address: string;
  addressDetail?: string;
  district?: string;
}

export interface PaymentFormData {
  method: PaymentMethod;
  cashGiven?: string;
  mealCardBrand?: MealCardBrand;
  ibanName?: string;
  ibanNumber?: string;
}

// ─── Kayıtlı Müşteri Adresi ──────────────────────────────────────────────────
// Bir telefon = bir müşteri; müşterinin birden fazla adresi olabilir (ev, iş…).
// Kuryenin teslimatta yakaladığı pin (geo) ADRESE aittir — aynı numaranın başka
// adresine yanlış pin taşınmasın diye.
export interface CustomerAddress {
  id: string;
  address: string;
  addressDetail?: string;
  district?: string;
  geo?: GeoPoint;
  useCount: number;
  lastUsedAt: Date;
}

// ─── Kayıtlı Müşteri ─────────────────────────────────────────────────────────
// address/addressDetail: varsayılan adresin kopyası (eski ekranlar bunu okur).
export interface SavedCustomer {
  id: string;
  name: string;
  phone: string;
  address: string;
  addressDetail?: string;
  addresses: CustomerAddress[];
  defaultAddressId?: string;
  orderCount: number;
  updatedAt: Date;
}

// ─── Müşteri kayıt kontrolü (Müşteriler → Kayıt Kontrolü) ──────────────────
// Numara müşterinin kimliğidir (tekil); bir numaranın çok adresi olabilir.
// Aynı adreste farklı numaralar serbesttir (ev/iş yeri) — sadece bilgi.
export interface CustomerCheckPerson {
  id: string;
  name: string;
  phone: string;
  orderCount: number;
}

export interface CustomerDataCheck {
  // Aynı numaraya (son 10 hane) açılmış birden fazla kayıt — olmamalı.
  duplicatePhones: { phone: string; records: (CustomerCheckPerson & { addressCount: number })[] }[];
  // Birden fazla kayıtlı adresi olan müşteriler.
  multiAddress: (CustomerCheckPerson & {
    addresses: { address: string; addressDetail?: string; useCount: number; hasPin: boolean }[];
  })[];
  // Farklı numaralarla kayıtlı aynı adres.
  sharedAddresses: { address: string; addressDetail?: string; customers: CustomerCheckPerson[] }[];
}

// ─── Müşteri Sipariş Geçmişi Özeti ───────────────────────────────────────────
// Müşteriler sayfasında "bu müşteri daha önce ne sipariş etmiş" dökümü için
// hafif satır. Tam Order yerine sadece görüntülenecek alanlar taşınır.
export interface CustomerHistoryItem {
  name: string;
  quantity: number;
  portionLabel?: string;
  totalPrice: number;
}

export interface CustomerOrderSummary {
  id: string;
  orderNumber: number;
  createdAt: Date;
  total: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  source: OrderSource;
  notes?: string;
  items: CustomerHistoryItem[];
}

// ─── Kurumsal Müşteri (Cari) ─────────────────────────────────────────────────
export type BillingType = "per_person" | "per_item";

export interface Corporate {
  id: string;
  name: string;
  phone?: string;
  address?: string;
  billingType: BillingType;
  pricePerPerson?: number; // sadece per_person tipinde anlamlı
  voucherCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export type CorporateInput = Omit<Corporate, "voucherCount" | "createdAt" | "updatedAt">;

// ─── Fiş Kalemi (per_item için) ─────────────────────────────────────────────
export interface VoucherItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  portionLabel?: string;
  note?: string;
}

// ─── Fiş (Voucher) ───────────────────────────────────────────────────────────
export interface Voucher {
  id: string;
  voucherNumber: number;
  corporateId: string;
  corporateName: string;
  billingType: BillingType;
  date: Date;
  // per_person alanları
  personCount?: number;
  pricePerPerson?: number;
  // per_item alanları
  items?: VoucherItem[];
  // ortak
  total: number;
  note?: string;
  paid: boolean;
  paidAt?: Date;
  paidAmount: number;
  createdAt: Date;
  updatedAt: Date;
}

export type VoucherInput =
  | {
      type: "per_person";
      corporateId: string;
      date: Date;
      personCount: number;
      pricePerPerson?: number;
      note?: string;
    }
  | {
      type: "per_item";
      corporateId: string;
      date: Date;
      items: VoucherItem[];
      note?: string;
    };

// ─── Tahsilat Hareketi (Payment) ─────────────────────────────────────────────
// Bir fiş üzerinde yapılan her tahsilat/iptal hareketi. delta pozitifse ödeme
// alındı, negatifse iptal/düzeltme. Toplamı fiş.paidAmount'a eşittir.
export type PaymentSource =
  | "manual_toggle" // tek tık ile tam tahsil/geri al
  | "manual_edit" // tahsilatı düzenle dialog'undan
  | "collect" // FIFO tutar tahsilatı
  | "period_paid"; // tüm ayı tahsil et

export interface Payment {
  id: string;
  voucherId: string;
  corporateId: string;
  delta: number;
  source: PaymentSource;
  note?: string;
  createdAt: Date;
  updatedAt: Date;
}

// ─── Dönemsel İstatistik ─────────────────────────────────────────────────────
export interface PeriodStats {
  count: number;
  total: number;
  paid: number;
  unpaid: number;
}

// Geriye dönük uyumluluk
export type MonthlyStats = PeriodStats;

// ─── Tahsilat görevi (kurye yalnız açık hesap tahsil etmeye gider) ───────────
export type CollectionTaskStatus =
  | "pending" // panel gönderdi, kurye henüz çıkmadı
  | "on-the-way" // kurye yola çıktı
  | "collected"
  | "failed" // kurye gitti, alınamadı
  | "cancelled";

export interface CollectionTaskEvent {
  type: "created" | "started" | "released" | "collected" | "failed" | "cancelled" | "closed";
  at: string; // ISO
  by?: string;
  note?: string;
}

export interface CollectionTaskView {
  id: string;
  kind: "task" | "door";
  status: CollectionTaskStatus;
  customer: {
    name: string;
    phone: string;
    address?: string;
    addressDetail?: string;
    district?: string;
    geo?: GeoPoint;
  };
  expectedAmount: number; // gönderildiği andaki borç
  // Şu anki kalan borç ve siparişleri (yalnız aktif görevlerde canlı hesaplanır).
  due?: number;
  dueOrders?: OpenAccountRef[];
  note?: string;
  courier?: string;
  createdAt: string;
  startedAt?: string;
  collectedAt?: string;
  failedAt?: string;
  cancelledAt?: string;
  failReason?: string;
  collectedAmount?: number;
  payment?: { method: PaymentMethod; mealCardBrand?: MealCardBrand };
  durationMin?: number;
  tripMin?: number;
  orderIds: string[];
  events: CollectionTaskEvent[];
  handedOverAt?: string;
}
