"use server";

import { connectDB } from "@/lib/mongodb";
import { FEEDBACK_KEY, readFeedbackConfig } from "@/lib/feedbackConfig";
import SettingModel from "@/models/Setting";
import { COMPLAINT_MAX, NOTE_MAX, feedbackPhone, type FeedbackConfig } from "@/lib/feedbackSlip";

// Sipariş fişlerinin altındaki değerlendirme alanının ayarları (/degerlendirme).

type Result = { ok: boolean; error?: string };

export async function getReceiptFeedback(): Promise<FeedbackConfig> {
  return readFeedbackConfig();
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function saveReceiptFeedback(input: FeedbackConfig): Promise<Result> {
  try {
    const value: FeedbackConfig = {
      shopName: text(input.shopName, 40),
      onApp: input.onApp === true,
      onPanel: input.onPanel === true,
      googleUrl: text(input.googleUrl, 300),
      whatsapp: text(input.whatsapp, 20),
      appNote: text(input.appNote, NOTE_MAX),
      googleNote: text(input.googleNote, NOTE_MAX),
      complaintOn: input.complaintOn === true,
      complaintNote: text(input.complaintNote, COMPLAINT_MAX),
    };
    if (!value.shopName) return { ok: false, error: "İşletme adı boş olamaz" };
    if (value.googleUrl && !(URL.canParse(value.googleUrl) && value.googleUrl.startsWith("https://"))) {
      return { ok: false, error: "Google bağlantısı https:// ile başlamalı" };
    }
    if (value.whatsapp && !feedbackPhone(value.whatsapp)) {
      return { ok: false, error: "WhatsApp numarası geçersiz (0532 123 45 67 gibi yazın)" };
    }
    await connectDB();
    await SettingModel.updateOne({ key: FEEDBACK_KEY }, { $set: { value } }, { upsert: true });
    return { ok: true };
  } catch (err) {
    console.error("[saveReceiptFeedback]", err);
    return { ok: false, error: "Kaydedilemedi" };
  }
}
