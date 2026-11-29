import mongoose, { Schema, type InferSchemaType } from "mongoose";

// Migros Yemek siparişleri — sipariş başına tek kayıt (orderId = Migros panelindeki no).
//
// Kaynak: Migros webhook'ları (app/api/migros/webhook/[event]).
//  - order-created   → kayıt oluşur (müşteri, adres, ürünler, ödeme, tutarlar)
//  - order-cancelled → cancelledAt
//  - delivery-status → Migros kuryesi akışı (deliveryStatus, courierName)
//
// Bizim tarafımızdaki adımlar (kabul, yola çıktı, teslim) Migros API'sine geri
// yazılır; hangi adımın Migros'a iletildiği migrosStep'te tutulur.

const OptionSchema = new Schema(
  { name: String, price: Number, excluded: Boolean },
  { _id: false },
);

const LineSchema = new Schema(
  {
    productId: { type: String },
    name: { type: String, default: "" },
    quantity: { type: Number, default: 1 },
    total: { type: Number, default: 0 }, // satır toplamı (TL, opsiyonlar dahil)
    note: { type: String, default: "" },
    options: { type: [OptionSchema], default: undefined },
  },
  { _id: false },
);

const MigrosOrderSchema = new Schema(
  {
    orderId: { type: Number, required: true, unique: true, index: true },
    storeId: { type: Number, required: true },
    storeName: { type: String },
    userId: { type: Number }, // müşteri id (iptal isteğinde gerekir)

    status: { type: String, default: "NEW_PENDING", index: true }, // Migros durumu
    deliveryProvider: { type: String }, // RESTAURANT | MIGROS
    deliveryStatus: { type: String }, // ASSIGNED_FOR_DELIVERY … DELIVERED (Migros kuryesi)
    migrosCourierName: { type: String },
    placedAt: { type: Date, index: true },
    shortCode: { type: String },
    description: { type: String },

    customerName: { type: String },
    customerPhone: { type: String },
    address: { type: String }, // adres detayı
    addressDirection: { type: String }, // adres tarifi
    city: { type: String },
    town: { type: String },
    district: { type: String }, // mahalle
    lat: { type: Number },
    lng: { type: Number },

    // Tutarlar (TL)
    total: { type: Number, default: 0 }, // indirimsiz
    customerTotal: { type: Number, default: 0 }, // müşterinin ödediği (tüm indirimler sonrası)
    restaurantDiscount: { type: Number, default: 0 },
    migrosDiscount: { type: Number, default: 0 },

    paymentName: { type: String }, // CASH_ON_DELIVERY, TICKET_ON_DELIVERY, ...
    paymentLabel: { type: String }, // "Kapıda Ödeme - Nakit"
    isOnlinePayment: { type: Boolean },

    note: { type: String },
    saveGreen: { type: Boolean }, // plastik çatal bıçak istemiyor
    contactless: { type: Boolean },
    ringDoorBell: { type: Boolean },

    lines: { type: [LineSchema], default: [] },
    raw: { type: Schema.Types.Mixed }, // gelen ham webhook (sorun çözmek için)

    // --- Migros'a yazılan adımlar ---
    migrosStep: { type: String }, // en son başarıyla iletilen: Approved | Prepared | Delivery | Completed | Rejected
    acceptedAt: { type: Date },
    acceptedBy: { type: String }, // "auto" ya da panel
    syncError: { type: String }, // son başarısız iletimin hatası (başarılı olunca silinir)
    syncErrorAt: { type: Date },
    cancelledAt: { type: Date, index: true },
    cancelledBy: { type: String }, // migros | restaurant

    // --- Bizim kurye akışımız ---
    courier: { type: String },
    shippedAt: { type: Date },
    deliveredAt: { type: Date, index: true },
    deliveredBy: { type: String },
    deliveryDurationMin: { type: Number },
    // Kapıda alınan paranın kasaya teslimi — bkz. Order.handedOverAt.
    handedOverAt: { type: Date },
    handoverId: { type: String },
  },
  { timestamps: true, versionKey: false },
);

export type MigrosOrderDocument = InferSchemaType<typeof MigrosOrderSchema>;

if (process.env.NODE_ENV !== "production" && mongoose.models.MigrosOrder) {
  mongoose.deleteModel("MigrosOrder");
}

const MigrosOrderModel =
  (mongoose.models.MigrosOrder as mongoose.Model<MigrosOrderDocument>) ??
  mongoose.model<MigrosOrderDocument>("MigrosOrder", MigrosOrderSchema);

export default MigrosOrderModel;
