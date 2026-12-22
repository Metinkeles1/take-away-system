import mongoose, { Schema, type InferSchemaType } from "mongoose";

// Google Ads hesabının panelde bilinen son hali: köprü en son ne zaman geldi,
// kampanyalar açık mı, bütçeleri ne. Kaynağı köprü script'i; ayarlar panelden.

const CampaignSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, default: "" },
    status: { type: String, default: "" }, // ENABLED | PAUSED
    type: { type: String, default: "" }, // PERFORMANCE_MAX | SEARCH …
    primaryStatus: { type: String, default: "" }, // Google'ın "gerçekten yayında mı" cevabı
    reasons: { type: [String], default: [] },
    dailyBudget: { type: Number, default: 0 }, // TL; 0 = günlük bütçe değil/okunamadı
    budgetShared: { type: Boolean, default: false }, // bütçe başka kampanyayla ortak
  },
  { _id: false },
);

const AdAccountSchema = new Schema(
  {
    accountId: { type: String, required: true, unique: true }, // 123-456-7890
    lastSeenAt: Date, // köprünün son geldiği an (gönderecek rakam olmasa bile)
    lastDeepAt: Date, // son 30 günün en son baştan alındığı an
    campaignsAt: Date, // kampanya durumlarının okunduğu an
    scriptVersion: { type: Number, default: 1 },
    canManage: { type: Boolean, default: false }, // script'te YONETIM açık mı
    maxDailyBudget: { type: Number, default: 0 }, // script'teki değişmez üst sınır
    campaigns: { type: [CampaignSchema], default: [] },
    settings: {
      type: new Schema(
        {
          monthlyCap: { type: Number, default: 0 }, // aylık harcama sınırı (TL), 0 = yok
          maxCallCost: { type: Number, default: 0 }, // bir aramaya en fazla (TL), 0 = yok
          openHour: { type: Number, default: 11 },
          closeHour: { type: Number, default: 24 },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
  },
  { timestamps: true, versionKey: false },
);

export type AdAccountDocument = InferSchemaType<typeof AdAccountSchema>;

if (process.env.NODE_ENV !== "production" && mongoose.models.AdAccount) {
  mongoose.deleteModel("AdAccount");
}

const AdAccountModel =
  (mongoose.models.AdAccount as mongoose.Model<AdAccountDocument>) ??
  mongoose.model<AdAccountDocument>("AdAccount", AdAccountSchema);

export default AdAccountModel;
