import mongoose, { Schema, type InferSchemaType } from "mongoose";

// Reklam hesabına verilen talimatlar = değişiklik kaydı. Panel yazar, köprü
// script'i uygular ve sonucu bildirir. Kayıt silinmez; geri alma da yeni kayıttır.

const AdCommandSchema = new Schema(
  {
    accountId: { type: String, required: true },
    campaignId: { type: String, required: true },
    campaignName: { type: String, default: "" },
    action: { type: String, enum: ["pause", "enable", "budget"], required: true },
    amount: Number, // yalnız budget: yeni günlük bütçe (TL)
    before: { type: String, default: "" }, // önceki durum (ENABLED/PAUSED) ya da bütçe
    by: { type: String, enum: ["panel", "rule"], default: "panel" },
    reason: { type: String, default: "" },
    status: {
      type: String,
      enum: ["pending", "done", "failed", "cancelled", "expired"],
      default: "pending",
    },
    error: String,
    finishedAt: Date,
  },
  { timestamps: true, versionKey: false },
);

AdCommandSchema.index({ accountId: 1, createdAt: -1 });

export type AdCommandDocument = InferSchemaType<typeof AdCommandSchema>;

if (process.env.NODE_ENV !== "production" && mongoose.models.AdCommand) {
  mongoose.deleteModel("AdCommand");
}

const AdCommandModel =
  (mongoose.models.AdCommand as mongoose.Model<AdCommandDocument>) ??
  mongoose.model<AdCommandDocument>("AdCommand", AdCommandSchema);

export default AdCommandModel;
