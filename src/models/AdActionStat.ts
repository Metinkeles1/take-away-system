import mongoose, { Schema, type InferSchemaType } from "mongoose";

// Reklamı görenlerin yaptığı işlemler (arama, yol tarifi, menüye bakma…):
// kampanya × gün × işlem başına tek kayıt. Türü `category` söyler (Google'ın sabit listesi).

const AdActionStatSchema = new Schema(
  {
    accountId: { type: String, required: true },
    campaignId: { type: String, required: true },
    date: { type: String, required: true }, // YYYY-MM-DD
    action: { type: String, required: true }, // Google Ads'teki işlem adı
    category: { type: String, default: "" }, // PHONE_CALL_LEAD | CONTACT | GET_DIRECTIONS …
    conversions: { type: Number, default: 0 }, // kampanya hedefi olarak sayılan
    allConversions: { type: Number, default: 0 }, // hepsi
  },
  { timestamps: true, versionKey: false },
);

AdActionStatSchema.index({ accountId: 1, campaignId: 1, date: 1, action: 1 }, { unique: true });

export type AdActionStatDocument = InferSchemaType<typeof AdActionStatSchema>;

if (process.env.NODE_ENV !== "production" && mongoose.models.AdActionStat) {
  mongoose.deleteModel("AdActionStat");
}

const AdActionStatModel =
  (mongoose.models.AdActionStat as mongoose.Model<AdActionStatDocument>) ??
  mongoose.model<AdActionStatDocument>("AdActionStat", AdActionStatSchema);

export default AdActionStatModel;
