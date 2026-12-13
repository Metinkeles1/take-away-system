// Değerlendirme alanı: sipariş fişlerinin altındaki kısa not (/degerlendirme).
// Fişin asıl işi sipariş; burası bilerek 2 kısa yazı + en fazla BİR karekod
// (iki karekod müşteriyi şaşırtıyor, fişi uzatıyordu).
// Müşteri yorumu farklı yerde bırakır: uygulamadan gelen sipariş → o uygulamada
// (karekod yok), telefon siparişi → Google (karekodlu).
// Şikayet satırı yorum isteğinin YERİNE değil yanında durur: herkes ikisini de görür.

export type FeedbackType = "app" | "google";

export interface FeedbackConfig {
  // Telefon siparişi fişinin başlığı. Trendyol fişi bunu kullanmaz: siparişin
  // geldiği hesabın adını basar.
  shopName: string;
  onApp: boolean; // Trendyol / Yemeksepeti otomatik fişlerinin altına ekle
  onPanel: boolean; // telefondan alınan siparişin fişinin altına ekle
  googleUrl: string; // Google "yorum yaz" bağlantısı
  whatsapp: string; // şikayet hattı ("" = satır basılmaz)
  appNote: string;
  googleNote: string;
  complaintOn: boolean;
  complaintNote: string; // numaradan önceki yazı
}

export const DEFAULT_FEEDBACK: FeedbackConfig = {
  shopName: "Konak Kebap",
  onApp: true,
  onPanel: true,
  googleUrl: "",
  whatsapp: "",
  appNote: "Bizi uygulamada puanlar mısınız?",
  googleNote: "Afiyet olsun! Kodu okutup Google'da yorum yazar mısınız?",
  complaintOn: true,
  complaintNote: "Sorun mu oldu? WhatsApp:",
};

// Yazılar kısa kalsın ki fiş uzamasın.
export const NOTE_MAX = 80;
export const COMPLAINT_MAX = 40;

export interface FeedbackContent {
  review: { text: string; url: string } | null; // url "" = karekodsuz
  complaint: { text: string; phone: string } | null;
}

// Fişte gerçekten ne basılacak. Google bağlantısı girilmemişse "kodu okutun"
// yazısı karekodsuz çıkmasın diye yorum isteği hiç basılmaz.
export function feedbackContent(type: FeedbackType, c: FeedbackConfig): FeedbackContent {
  const text = (type === "app" ? c.appNote : c.googleNote).trim();
  const url = type === "google" ? c.googleUrl.trim() : "";
  const p = feedbackPhone(c.whatsapp);
  return {
    review: text && (type === "app" || url) ? { text, url } : null,
    complaint:
      c.complaintOn && p
        ? {
            text: c.complaintNote.trim(),
            phone: `0${p.slice(2, 5)} ${p.slice(5, 8)} ${p.slice(8, 10)} ${p.slice(10)}`,
          }
        : null,
  };
}

// Yerel (0532…) ya da uluslararası yazılmış numara → 90XXXXXXXXXX; geçersizse "".
export function feedbackPhone(raw: string): string {
  const d = raw.replace(/\D/g, "").replace(/^00/, "").replace(/^0/, "");
  if (d.length === 10) return `90${d}`;
  return /^90\d{10}$/.test(d) ? d : "";
}
