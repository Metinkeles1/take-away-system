import mongoose, { Schema, type InferSchemaType } from "mongoose";

// ─── Tahsilat görevi ─────────────────────────────────────────────────────────
// Kuryenin müşteriye YALNIZCA açık hesap tahsil etmeye gittiği iş (sipariş yok,
// fiş/mutfak yok). Aynı zamanda her kapı tahsilatının kalıcı kaydıdır: kurye yeni
// sipariş teslim ederken eski borcu aldığında da (kind "door") burada iz kalır.
//
// Zaman damgaları: createdAt (panel gönderdi) → startedAt (kurye yola çıktı) →
// collectedAt / failedAt / cancelledAt. Süreler dakika olarak ayrıca saklanır.
// Alınan nakit/kart para kasaya teslim edilene kadar "kuryedeki para"da görünür
// (handedOverAt boş).

const EventSchema = new Schema(
  {
    type: {
      type: String,
      enum: ["created", "started", "released", "collected", "failed", "cancelled", "closed"],
      required: true,
    },
    at: { type: Date, required: true },
    by: String, // kurye adı ya da "Panel"
    note: String,
  },
  { _id: false },
);

const CollectionTaskSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    // "task": panelden gönderilen tahsilat görevi. "door": kurye sipariş
    // teslim ederken kapıda borcu aldı (görev açılmadan, doğrudan tahsil).
    kind: { type: String, enum: ["task", "door"], default: "task" },
    status: {
      type: String,
      enum: ["pending", "on-the-way", "collected", "failed", "cancelled"],
      default: "pending",
      index: true,
    },
    customer: {
      type: new Schema(
        {
          name: { type: String, required: true },
          phone: { type: String, required: true },
          address: String,
          addressDetail: String,
          district: String,
          geo: {
            type: new Schema(
              { lat: Number, lng: Number, accuracy: Number },
              { _id: false },
            ),
            default: undefined,
          },
        },
        { _id: false },
      ),
      required: true,
    },
    // Gönderildiği andaki borç (bilgi amaçlı). Kuryeye gösterilen tutar canlı hesaplanır.
    expectedAmount: { type: Number, required: true },
    orderIds: { type: [String], default: [] }, // tahsilatın dağıtıldığı siparişler
    note: String, // panelin kuryeye notu ("akşam 6'dan sonra evde")
    courier: String,
    createdBy: String,
    startedAt: Date,
    collectedAt: Date,
    failedAt: Date,
    cancelledAt: Date,
    failReason: String,
    collectedAmount: Number,
    payment: {
      type: new Schema(
        {
          method: {
            type: String,
            enum: ["cash", "card", "online", "meal_card", "iban"],
            required: true,
          },
          mealCardBrand: String,
        },
        { _id: false },
      ),
      default: undefined,
    },
    // Gönderimden tahsilata toplam süre / yola çıkıştan tahsilata süre (dk).
    durationMin: Number,
    tripMin: Number,
    events: { type: [EventSchema], default: [] },
    // Kuryedeki paranın kasaya teslim edildiği an (CashHandover.id).
    handedOverAt: Date,
    handoverId: String,
  },
  { timestamps: true, versionKey: false },
);

CollectionTaskSchema.index({ "customer.phone": 1, status: 1 });
CollectionTaskSchema.index({ createdAt: -1 });
CollectionTaskSchema.index({ status: 1, collectedAt: -1 });

export type CollectionTaskDocument = InferSchemaType<typeof CollectionTaskSchema>;

if (process.env.NODE_ENV !== "production" && mongoose.models.CollectionTask) {
  mongoose.deleteModel("CollectionTask");
}

const CollectionTaskModel =
  (mongoose.models.CollectionTask as mongoose.Model<CollectionTaskDocument>) ??
  mongoose.model<CollectionTaskDocument>("CollectionTask", CollectionTaskSchema);

export default CollectionTaskModel;
