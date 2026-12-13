import { memo } from "react";
import qrcode from "qrcode-generator";

import { feedbackPhone, type FeedbackSlipConfig, type FeedbackSlipType } from "@/lib/feedbackSlip";

// Değerlendirme fişinin kendisi: ekrandaki önizleme ve basılan kağıt aynı bileşen.
// Ölçüler diğer fişlerle aynı (72 mm kağıt, 64 mm güvenli alan).

const PAPER_WIDTH = "72mm";
const CONTENT_WIDTH = "64mm";

// memo: yazı yazarken 50 kopyanın karekodu her tuşta yeniden hesaplanmasın.
const Qr = memo(function Qr({ value, size, label }: { value: string; size: string; label: string }) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!qr.isDark(y, x)) continue;
      const from = x;
      while (x + 1 < n && qr.isDark(y, x + 1)) x++; // yan yana kareler tek parça
      const w = x - from + 1;
      d += `M${from} ${y}h${w}v1h-${w}z`;
    }
  }
  return (
    <svg
      viewBox={`0 0 ${n} ${n}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
      style={{ display: "block", width: size, height: size, margin: "3mm auto" }}
    >
      <path d={d} fill="#000" />
    </svg>
  );
});

const STAR = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 ? 4.2 : 10;
  const a = Math.PI * (i / 5 - 0.5);
  return `${(12 + r * Math.cos(a)).toFixed(2)},${(12 + r * Math.sin(a)).toFixed(2)}`;
}).join(" ");

function Stars() {
  return (
    <svg viewBox="0 0 120 24" aria-hidden style={{ display: "block", width: "42mm", margin: "1.5mm auto" }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <polygon key={i} points={STAR} transform={`translate(${i * 24} 0)`} fill="none" stroke="#000" strokeWidth="1.3" />
      ))}
    </svg>
  );
}

export function FeedbackSlip({
  type,
  config,
  shopName,
}: {
  type: FeedbackSlipType;
  config: FeedbackSlipConfig;
  shopName: string;
}) {
  const title = (type === "app" ? config.appTitle : config.googleTitle).trim();
  const text = (type === "app" ? config.appText : config.googleText).trim();
  const googleUrl = type === "google" ? config.googleUrl.trim() : "";
  const complaintTitle = config.complaintTitle.trim();
  const complaintText = config.complaintText.trim();
  const phone = feedbackPhone(config.whatsapp);

  return (
    <div
      className="feedback-slip"
      style={{
        width: PAPER_WIDTH,
        boxSizing: "border-box",
        padding: "2mm 0 4mm",
        background: "#fff",
        color: "#000",
        fontFamily: "Arial, sans-serif",
        textAlign: "center",
        lineHeight: 1.25,
        overflowWrap: "break-word",
      }}
    >
      <div style={{ width: CONTENT_WIDTH, margin: "0 auto" }}>
        {shopName.trim() && (
          <div style={{ fontSize: "20px", fontWeight: 700 }}>{shopName.trim().toLocaleUpperCase("tr")}</div>
        )}
        <div style={{ borderTop: "1px solid #000", margin: "2mm 0" }} />

        {title && <div style={{ fontSize: "18px", fontWeight: 700 }}>{title}</div>}
        <Stars />
        {text && <div style={{ fontSize: "13px" }}>{text}</div>}
        {googleUrl && <Qr value={googleUrl} size="33mm" label="Google yorum karekodu" />}

        {config.complaintOn && (complaintTitle || complaintText) && (
          <>
            <div style={{ borderTop: "1px dashed #000", margin: "3mm 0 2mm" }} />
            {complaintTitle && <div style={{ fontSize: "15px", fontWeight: 700 }}>{complaintTitle}</div>}
            {complaintText && <div style={{ fontSize: "13px" }}>{complaintText}</div>}
            {phone && (
              <>
                <Qr value={`https://wa.me/${phone}`} size="25mm" label="WhatsApp karekodu" />
                <div style={{ fontSize: "13px", fontWeight: 700 }}>
                  WhatsApp: 0{phone.slice(2, 5)} {phone.slice(5, 8)} {phone.slice(8, 10)} {phone.slice(10)}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// Her kopya ayrı sayfa → yazıcı (ayarı uygunsa) fişleri tek tek keser.
export const FEEDBACK_PRINT_STYLE = `
  @page { size: ${PAPER_WIDTH} auto; margin: 0; }
  @media print {
    html, body { margin: 0 !important; padding: 0 !important; width: ${PAPER_WIDTH} !important; background: #fff !important; }
    .feedback-slip { break-inside: avoid; break-after: page; }
    .feedback-slip:last-child { break-after: auto; }
  }
`;
