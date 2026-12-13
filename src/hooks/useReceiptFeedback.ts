"use client";

import { useEffect, useState } from "react";
import { getReceiptFeedback } from "@/actions/feedbackSlip";
import type { FeedbackConfig } from "@/lib/feedbackSlip";

// Son okunan ayar bellekte: fiş bileşeni yeniden açılınca yorum alanı hemen
// hazır olsun (yazdırma ayarın gelmesini beklemez), arkadan tazelenir.
let last: FeedbackConfig | null = null;

export function useReceiptFeedback(): FeedbackConfig | null {
  const [cfg, setCfg] = useState(last);

  useEffect(() => {
    let alive = true;
    getReceiptFeedback()
      .then((c) => {
        last = c;
        if (alive) setCfg(c);
      })
      .catch(() => {}); // okunamazsa fiş yorum alanı olmadan basılır
    return () => {
      alive = false;
    };
  }, []);

  return cfg;
}
