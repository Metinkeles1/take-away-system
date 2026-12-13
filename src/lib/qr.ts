import qrcode from "qrcode-generator";

// Karekod → satır satır "1" (siyah) / "0". Hem tarayıcı fişi (SVG) hem kasadaki
// yazıcı programı (agent.ps1) aynı satırları çizer.
export function qrRows(value: string): string[] {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, y) =>
    Array.from({ length: n }, (_, x) => (qr.isDark(y, x) ? "1" : "0")).join(""),
  );
}

// Karekod kenarı (mm): normalde 20; uzun bağlantıda kareler okunmaz kadar
// küçülmesin diye büyür.
export const qrSizeMm = (modules: number) => Math.min(38, Math.max(20, Math.round(modules * 0.6)));
