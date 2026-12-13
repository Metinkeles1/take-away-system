import { memo } from "react";

import { feedbackContent, type FeedbackConfig, type FeedbackType } from "@/lib/feedbackSlip";
import { qrRows, qrSizeMm } from "@/lib/qr";

// Panel sipariş fişinin altındaki değerlendirme alanı (ayar sayfasındaki önizleme
// de bu). Kasa programının bastığı karşılığı: lib/printAgent/feedback.

// memo: yazı yazarken karekod her tuşta yeniden hesaplanmasın.
const Qr = memo(function Qr({ value, label }: { value: string; label: string }) {
  const rows = qrRows(value);
  const size = `${qrSizeMm(rows.length)}mm`;
  let d = "";
  rows.forEach((row, y) => {
    for (const run of row.matchAll(/1+/g)) {
      const w = run[0].length; // yan yana kareler tek parça
      d += `M${run.index} ${y}h${w}v1h-${w}z`;
    }
  });
  return (
    <svg
      viewBox={`0 0 ${rows.length} ${rows.length}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
      style={{ display: "block", width: size, height: size, flexShrink: 0 }}
    >
      <path d={d} fill="#000" />
    </svg>
  );
});

const STAR = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 ? 4.6 : 11;
  const a = Math.PI * (i / 5 - 0.5);
  return `${(13.5 + r * Math.cos(a)).toFixed(2)},${(12 + r * Math.sin(a)).toFixed(2)}`;
}).join(" ");

function Stars() {
  return (
    <svg viewBox="0 0 135 24" aria-hidden style={{ display: "block", width: "34mm", margin: "1mm auto" }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <polygon key={i} points={STAR} transform={`translate(${i * 27} 0)`} fill="#000" />
      ))}
    </svg>
  );
}

export function FeedbackBlock({ type, config }: { type: FeedbackType; config: FeedbackConfig }) {
  const { review, complaint } = feedbackContent(type, config);
  if (!review && !complaint) return null;

  const lines = (
    <>
      {review && <div style={{ fontSize: review.url ? "13px" : "15px", fontWeight: 700 }}>{review.text}</div>}
      {/* Karekod yoksa göze yıldızlar çarpsın. */}
      {review && !review.url && <Stars />}
      {complaint && (
        <div style={{ fontSize: "12px", marginTop: "3px" }}>
          {complaint.text} <span style={{ whiteSpace: "nowrap" }}>{complaint.phone}</span>
        </div>
      )}
    </>
  );
  return (
    <div
      style={{
        borderTop: "1px dashed #000",
        marginTop: "5px",
        paddingTop: "5px",
        fontFamily: "Arial, sans-serif",
        lineHeight: 1.25,
        overflowWrap: "break-word",
        color: "#000",
      }}
    >
      {review?.url ? (
        <div style={{ display: "flex", alignItems: "center", gap: "3mm", breakInside: "avoid" }}>
          <Qr value={review.url} label="Google yorum karekodu" />
          <div style={{ minWidth: 0, flex: 1 }}>{lines}</div>
        </div>
      ) : (
        <div style={{ textAlign: "center" }}>{lines}</div>
      )}
    </div>
  );
}
