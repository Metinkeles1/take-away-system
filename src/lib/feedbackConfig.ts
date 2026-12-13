import "server-only";

import { connectDB } from "@/lib/mongodb";
import SettingModel from "@/models/Setting";
import { DEFAULT_FEEDBACK, type FeedbackConfig } from "@/lib/feedbackSlip";

export const FEEDBACK_KEY = "feedbackSlip";

export async function readFeedbackConfig(): Promise<FeedbackConfig> {
  await connectDB();
  const doc = await SettingModel.findOne({ key: FEEDBACK_KEY }).lean<{ value?: Partial<FeedbackConfig> }>();
  const value = { ...DEFAULT_FEEDBACK, ...doc?.value };
  return { ...value, shopName: value.shopName.trim() || DEFAULT_FEEDBACK.shopName }; // fiş başlıksız çıkmasın
}
