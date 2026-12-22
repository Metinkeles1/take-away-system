import type { Metadata } from "next";
import { AdsPage } from "@/components/ads/AdsPage";

export const metadata: Metadata = { title: "Reklam" };

// Google Ads: durum, öneriler, yönetim ve ölçüm. Modül: src/lib/ads (README).
export default function ReklamPage() {
  return <AdsPage />;
}
