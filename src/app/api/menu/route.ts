import { NextResponse } from "next/server";
import { getAvailableProducts, getProductSalesRanking } from "@/actions/products";
import { getCategoryOptions } from "@/actions/menuOptions";

// Sipariş ekranının menüsü tek istekte. Server action değil GET: action'lar
// sırayla çalışır; sipariş listesi yenilenirken ürünler onu bekliyordu.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [items, salesRank, categoryOptions] = await Promise.all([
      getAvailableProducts(),
      // Sıralama / seçenekler okunamazsa menü yine açılsın.
      getProductSalesRanking().catch(() => null),
      getCategoryOptions().catch(() => null),
    ]);
    return NextResponse.json({ items, salesRank, categoryOptions });
  } catch (err) {
    console.error("[GET /api/menu]", err);
    return NextResponse.json({ error: "Menü getirilemedi" }, { status: 500 });
  }
}
