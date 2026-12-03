import mongoose, { Schema, type InferSchemaType } from "mongoose";

// Google Ads saatlik rakamları — kampanya × gün × saat başına tek kayıt.
//
// Kaynak: Google Ads hesabına konan köprü script'i (Masaüstü/Google Ads/02-kopru.js)
// her saat son birkaç günü /api/ads/ingest'e gönderir; aynı satır gelirse üzerine yazılır
// (Google geçmiş saatlerin rakamını sonradan düzeltebiliyor).
// Saat ve gün, Google Ads hesabının saat dilimindedir (Türkiye).

const AdHourlyStatSchema = new Schema(
  {
    accountId: { type: String, required: true }, // Google Ads müşteri no (123-456-7890)
    campaignId: { type: String, required: true },
    campaignName: { type: String, default: "" },
    date: { type: String, required: true }, // YYYY-MM-DD
    hour: { type: Number, required: true }, // 0-23
    cost: { type: Number, default: 0 }, // hesabın para birimi (TL)
    impressions: { type: Number, default: 0 },
    clicks: { type: Number, default: 0 },
    conversions: { type: Number, default: 0 }, // kampanyanın hedeflediği (şu an: reklamdan telefon araması)
    allConversions: { type: Number, default: 0 }, // sayılmayanlar dahil (yol tarifi, menü görüntüleme…)
  },
  { timestamps: true, versionKey: false },
);

AdHourlyStatSchema.index({ accountId: 1, campaignId: 1, date: 1, hour: 1 }, { unique: true });
AdHourlyStatSchema.index({ date: 1 });

export type AdHourlyStatDocument = InferSchemaType<typeof AdHourlyStatSchema>;

if (process.env.NODE_ENV !== "production" && mongoose.models.AdHourlyStat) {
  mongoose.deleteModel("AdHourlyStat");
}

const AdHourlyStatModel =
  (mongoose.models.AdHourlyStat as mongoose.Model<AdHourlyStatDocument>) ??
  mongoose.model<AdHourlyStatDocument>("AdHourlyStat", AdHourlyStatSchema);

export default AdHourlyStatModel;
