// Değerlendirme fişi — siparişten bağımsız, istenildiği kadar basılıp pakete
// konan kart (/degerlendirme). İki çeşidi var, çünkü müşteri yorumu farklı
// yerde bırakır: uygulamadan gelen sipariş → o uygulamada, telefon/salon → Google.
// Şikayet alanı yorum isteğinin YERİNE değil yanında durur: herkes ikisini de görür.

export type FeedbackSlipType = "app" | "google";

export interface FeedbackSlipConfig {
  shopName: string; // fişin üstündeki ad ("" = ilk Trendyol hesabının adı)
  googleUrl: string; // Google "yorum yaz" bağlantısı
  whatsapp: string; // şikayet hattı ("" = karekod basılmaz)
  appTitle: string;
  appText: string;
  googleTitle: string;
  googleText: string;
  complaintOn: boolean;
  complaintTitle: string;
  complaintText: string;
}

export const DEFAULT_FEEDBACK_SLIP: FeedbackSlipConfig = {
  shopName: "",
  googleUrl: "",
  whatsapp: "",
  appTitle: "AFİYET OLSUN!",
  appText:
    "Görüşünüz bizim için değerli. Siparişi verdiğiniz uygulamada Siparişlerim bölümünden bize puan ve yorum bırakır mısınız?",
  googleTitle: "AFİYET OLSUN!",
  googleText: "Görüşünüz bizim için değerli. Kameranızı koda tutun, Google'da yorumunuzu paylaşın.",
  complaintOn: true,
  complaintTitle: "BİR SORUN MU OLDU?",
  complaintText: "Eksik, yanlış ya da beğenmediğiniz bir şey varsa bize yazın, hemen ilgilenelim.",
};

export const MAX_FEEDBACK_COPIES = 50;

// Yerel (0532…) ya da uluslararası yazılmış numara → wa.me biçimi; geçersizse "".
export function feedbackPhone(raw: string): string {
  const d = raw.replace(/\D/g, "").replace(/^00/, "").replace(/^0/, "");
  if (d.length === 10) return `90${d}`;
  return /^90\d{10}$/.test(d) ? d : "";
}
