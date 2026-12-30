import { NextResponse } from "next/server";
import { getPrintAlerts } from "@/actions/printAlerts";
import { getYemeksepetiAlert } from "@/actions/yemeksepeti";

// Her sayfanın üstündeki uyarılar (basılamayan fiş + susan Yemeksepeti
// eklentisi) tek istekte. GET: server action kuyruğunu tıkamasın.
export const dynamic = "force-dynamic";

export async function GET() {
  const [print, yemeksepeti] = await Promise.all([getPrintAlerts(), getYemeksepetiAlert()]);
  return NextResponse.json({ print, yemeksepeti });
}
