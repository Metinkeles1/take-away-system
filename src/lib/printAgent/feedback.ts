import "server-only";

import { readFeedbackConfig } from "@/lib/feedbackConfig";
import { DEFAULT_FEEDBACK, feedbackContent, type FeedbackConfig, type FeedbackType } from "@/lib/feedbackSlip";
import { qrRows, qrSizeMm } from "@/lib/qr";
import type { ReceiptLine } from "./receipt";

// Kasa programının bastığı sipariş fişlerinin altındaki değerlendirme alanı.
// Tarayıcı fişindeki karşılığı: components/feedback/FeedbackBlock.

export function buildFeedbackLines(type: FeedbackType, cfg: FeedbackConfig): ReceiptLine[] {
  const { review, complaint } = feedbackContent(type, cfg);
  if (!review && !complaint) return [];
  const contact = complaint ? `${complaint.text} ${complaint.phone}`.trim() : "";
  const out: ReceiptLine[] = [{ k: "hr" }];
  if (review?.url) {
    const m = qrRows(review.url);
    out.push({ k: "qr", m, w: Math.round((qrSizeMm(m.length) / 25.4) * 100), x: review.text, n: contact });
    return out;
  }
  // Karekod yok → göze yıldızlar çarpsın, düz yazı fişte kayboluyordu.
  if (review) {
    out.push({ k: "t", x: review.text, s: 2, pt: 11, b: true, a: "c" }, { k: "stars" });
  }
  if (contact) out.push({ k: "t", x: contact, s: 1, pt: 9, a: "c" });
  return out;
}

// Ayar okunamazsa varsayılanla devam: bu yüzden sipariş fişi asla gecikmesin.
async function readSafe(): Promise<FeedbackConfig | null> {
  try {
    return await readFeedbackConfig();
  } catch (err) {
    console.warn("[fiş ayarları]", err);
    return null;
  }
}

// Trendyol / Yemeksepeti fişlerinin altı.
export async function appReceiptFooter(): Promise<ReceiptLine[]> {
  const cfg = await readSafe();
  return cfg?.onApp ? buildFeedbackLines("app", cfg) : [];
}

// Telefon siparişi fişi: başlıktaki işletme adı + altı.
export async function panelReceiptSettings(): Promise<{ shopName: string; footer: ReceiptLine[] }> {
  const cfg = await readSafe();
  return {
    shopName: cfg?.shopName ?? DEFAULT_FEEDBACK.shopName,
    footer: cfg?.onPanel ? buildFeedbackLines("google", cfg) : [],
  };
}
