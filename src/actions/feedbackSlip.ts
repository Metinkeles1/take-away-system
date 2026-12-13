"use server";

import { connectDB } from "@/lib/mongodb";
import SettingModel from "@/models/Setting";
import { getTrendyolAccounts } from "@/lib/integrations/trendyol/accounts";
import { DEFAULT_FEEDBACK_SLIP, feedbackPhone, type FeedbackSlipConfig } from "@/lib/feedbackSlip";

// Değerlendirme fişinin (/degerlendirme) yazıları ve bağlantıları.

const KEY = "feedbackSlip";

export type FeedbackSlipPage = {
  config: FeedbackSlipConfig;
  shopNames: string[]; // Trendyol hesap adları (çok işletmede fiş hangi ad ile çıksın)
};

type Result = { ok: boolean; error?: string };

export async function getFeedbackSlipPage(): Promise<FeedbackSlipPage> {
  await connectDB();
  const [doc, accounts] = await Promise.all([
    SettingModel.findOne({ key: KEY }).lean<{ value?: Partial<FeedbackSlipConfig> }>(),
    getTrendyolAccounts().catch(() => []),
  ]);
  return {
    config: { ...DEFAULT_FEEDBACK_SLIP, ...doc?.value },
    shopNames: [...new Set(accounts.map((a) => a.name.trim()).filter(Boolean))],
  };
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function saveFeedbackSlip(input: FeedbackSlipConfig): Promise<Result> {
  try {
    const value: FeedbackSlipConfig = {
      shopName: text(input.shopName, 40),
      googleUrl: text(input.googleUrl, 300),
      whatsapp: text(input.whatsapp, 20),
      appTitle: text(input.appTitle, 40),
      appText: text(input.appText, 300),
      googleTitle: text(input.googleTitle, 40),
      googleText: text(input.googleText, 300),
      complaintOn: input.complaintOn === true,
      complaintTitle: text(input.complaintTitle, 40),
      complaintText: text(input.complaintText, 300),
    };
    if (value.googleUrl && !(URL.canParse(value.googleUrl) && value.googleUrl.startsWith("https://"))) {
      return { ok: false, error: "Google bağlantısı https:// ile başlamalı" };
    }
    if (value.whatsapp && !feedbackPhone(value.whatsapp)) {
      return { ok: false, error: "WhatsApp numarası geçersiz (0532 123 45 67 gibi yazın)" };
    }
    await connectDB();
    await SettingModel.updateOne({ key: KEY }, { $set: { value } }, { upsert: true });
    return { ok: true };
  } catch (err) {
    console.error("[saveFeedbackSlip]", err);
    return { ok: false, error: "Kaydedilemedi" };
  }
}
