import { connectDB } from "@/lib/mongodb";
import SettingModel from "@/models/Setting";

// Eklentinin yaşam sinyali: kasadaki panel sekmesi ~20 sn'de bir iş sorarken
// yazılır. Sinyal kesilirse (sekme/bilgisayar kapandı, uyudu) ya da sipariş
// listesi gelmiyorsa (oturum düştü) panelin üstünde uyarı çıkar.
const KEY = "ysHeartbeat";
const STALE_MS = 3 * 60_000;
const FORGET_MS = 24 * 60 * 60_000; // bir gündür hiç yok → kullanılmıyor say

export type YsHeartbeat = { at: string; listAt: string | null; version: string | null };
export type YsAlert = { kind: "offline" | "list"; since: string };

export async function recordHeartbeat(version: string | null, listAgeSec: number | null): Promise<void> {
  await connectDB();
  const now = Date.now();
  const value: YsHeartbeat = {
    at: new Date(now).toISOString(),
    listAt: listAgeSec === null ? null : new Date(now - listAgeSec * 1000).toISOString(),
    version,
  };
  await SettingModel.updateOne({ key: KEY }, { $set: { value } }, { upsert: true });
}

export async function readHeartbeat(): Promise<YsHeartbeat | null> {
  await connectDB();
  const doc = await SettingModel.findOne({ key: KEY }).lean<{ value?: YsHeartbeat }>();
  return doc?.value ?? null;
}

export function heartbeatAlert(hb: YsHeartbeat | null, now = Date.now()): YsAlert | null {
  if (!hb) return null;
  const age = now - Date.parse(hb.at);
  if (age > FORGET_MS) return null;
  if (age > STALE_MS) return { kind: "offline", since: hb.at };
  if (hb.listAt && now - Date.parse(hb.listAt) > STALE_MS) return { kind: "list", since: hb.listAt };
  return null;
}
