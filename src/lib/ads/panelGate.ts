import OrderModel from "@/models/Order";
import { phoneKey } from "@/lib/utils";

// Reklam modülünün panele açılan TEK kapısı. Modül ayrı ürüne taşınırsa yalnız bu
// dosya yeniden yazılır (ör. siparişleri başka bir sistemden okur).

export interface PhoneOrder {
  at: Date;
  isNew: boolean; // bu numaranın ilk siparişi
}

/** `from`dan bu yana telefonla gelen siparişler (iptaller hariç). */
export async function getPhoneOrders(from: Date): Promise<PhoneOrder[]> {
  type Row = { createdAt: Date; customer?: { phone?: string } };
  const rows = (await OrderModel.find({
    status: { $ne: "cancelled" },
    source: { $in: ["manual", null] }, // eski kayıtlarda kaynak alanı yok
  })
    .select({ createdAt: 1, "customer.phone": 1 })
    .sort({ createdAt: 1 })
    .lean()) as unknown as Row[];

  const seen = new Set<string>();
  const out: PhoneOrder[] = [];
  for (const r of rows) {
    const key = phoneKey(r.customer?.phone ?? "");
    // Eksik/uydurma numara (gel-al vb.) yeni müşteri sayılmaz.
    const isNew = key.length === 10 && !seen.has(key);
    if (isNew) seen.add(key);
    const at = new Date(r.createdAt);
    if (at >= from) out.push({ at, isNew });
  }
  return out;
}
