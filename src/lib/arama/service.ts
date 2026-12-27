import "server-only";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { connectDB } from "@/lib/mongodb";
import { toLocalPhone } from "@/lib/utils";
import { apkInfo } from "./apk";
import { lookupCaller } from "./bridge";
import { Call, CallDevice, CallSetting, type CallDeviceDoc } from "./models";
import { signalChanged } from "./signal";
import { CARD_WINDOW_MS, type ActiveCalls, type AramaSettings, type CallerInfo, type IncomingCall } from "./types";

const KEY = "ana";
const PAIR_TTL_MS = 10 * 60_000;
const PAIR_MAX_TRIES = 5;
const MAX_CALLS = 8;
const QUEUE_MAX_MS = 12 * 3_600_000; // dünden kalan sıra bugüne taşınmasın

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export async function isEnabled(): Promise<boolean> {
  await connectDB();
  const s = await CallSetting.findOne({ key: KEY }).select("enabled").lean();
  return !!s?.enabled;
}

export async function setEnabled(enabled: boolean): Promise<void> {
  await connectDB();
  if (enabled) {
    await Promise.all([CallSetting.createIndexes(), CallDevice.createIndexes(), Call.createIndexes()]);
  }
  await CallSetting.updateOne({ key: KEY }, { $set: { enabled } }, { upsert: true });
  await signalChanged();
}

// ─── Telefon eşleştirme ─────────────────────────────────────────────────────

/** 10 dakika geçerli, tek kullanımlık 6 haneli kod. Yenisi eskisini geçersiz kılar. */
export async function createPairCode(): Promise<string | null> {
  if (!(await isEnabled())) return null;
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await CallSetting.updateOne(
    { key: KEY },
    { $set: { pairHash: sha(code), pairExpiresAt: new Date(Date.now() + PAIR_TTL_MS), pairTries: 0 } },
  );
  return code;
}

export async function pairDevice(code: string, name: string): Promise<string | null> {
  await connectDB();
  // Deneme sayısı koddan bağımsız artar: 6 hane deneme yanılmayla bulunamasın.
  const s = await CallSetting.findOneAndUpdate(
    {
      key: KEY,
      enabled: true,
      pairExpiresAt: { $gt: new Date() },
      pairTries: { $lt: PAIR_MAX_TRIES },
    },
    { $inc: { pairTries: 1 } },
  ).lean();
  if (!s?.pairHash || s.pairHash !== sha(code)) return null;
  const used = await CallSetting.updateOne(
    { key: KEY, pairHash: s.pairHash },
    { $unset: { pairHash: 1, pairExpiresAt: 1, pairTries: 1 } },
  );
  if (used.modifiedCount !== 1) return null; // aynı kodu başka telefon kaptı

  const token = randomBytes(32).toString("base64url");
  await CallDevice.create({
    id: randomUUID(),
    name: name.trim().slice(0, 60) || "Android telefon",
    tokenHash: sha(token),
    lastSeenAt: new Date(),
  });
  return token;
}

export async function deviceFromHeader(header: string | null): Promise<CallDeviceDoc | null> {
  const token = header?.replace(/^Bearer\s+/i, "") ?? "";
  if (token.length < 32) return null;
  await connectDB();
  return CallDevice.findOneAndUpdate(
    { tokenHash: sha(token) },
    { $set: { lastSeenAt: new Date() } },
    { returnDocument: "after" },
  ).lean<CallDeviceDoc>();
}

export async function removeDevice(id: string): Promise<void> {
  await connectDB();
  await CallDevice.deleteOne({ id });
}

// ─── Aramalar ───────────────────────────────────────────────────────────────

export interface CallInput {
  id: string;
  phone: string;
  agoMs: number;
  test: boolean;
}

export function parseCall(body: unknown): CallInput | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const id = typeof b.id === "string" ? b.id : "";
  const phone = toLocalPhone(typeof b.phone === "string" ? b.phone : "");
  if (!/^[\w-]{8,64}$/.test(id) || phone.length < 3 || phone.length > 20) return null;
  // Saat telefondan alınmaz (yanlış olabilir); telefon "kaç ms önce" der.
  const ago = typeof b.agoMs === "number" && Number.isFinite(b.agoMs) ? b.agoMs : 0;
  return { id, phone, agoMs: Math.min(Math.max(ago, 0), 60 * 60_000), test: b.test === true };
}

export async function recordCall(input: CallInput, deviceId: string): Promise<CallerInfo> {
  await connectDB();
  try {
    await Call.updateOne(
      { id: input.id },
      {
        $setOnInsert: {
          phone: input.phone,
          at: new Date(Date.now() - input.agoMs),
          deviceId,
          test: input.test,
        },
      },
      { upsert: true },
    );
  } catch (err) {
    // Aynı arama aynı anda iki yoldan geldi; kayıt zaten var.
    if ((err as { code?: number }).code !== 11000) throw err;
  }
  await signalChanged();
  return lookupCaller(input.phone);
}

export async function activeCalls(queuedIds: string[]): Promise<ActiveCalls> {
  if (!(await isEnabled())) return { enabled: false, calls: [] };
  const docs = await Call.find({
    handledAt: { $exists: false },
    $or: [
      { at: { $gt: new Date(Date.now() - CARD_WINDOW_MS) } },
      { id: { $in: queuedIds }, at: { $gt: new Date(Date.now() - QUEUE_MAX_MS) } },
    ],
  })
    .sort({ at: -1 })
    .limit(20)
    .lean();
  // Aynı numara üst üste ararsa tek kart.
  const latest = [...new Map([...docs].reverse().map((d) => [d.phone, d])).values()]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, MAX_CALLS);
  const calls = await Promise.all(
    latest.map(
      async (d): Promise<IncomingCall> => ({
        id: d.id,
        phone: d.phone,
        at: d.at.toISOString(),
        test: !!d.test,
        caller: await lookupCaller(d.phone),
      }),
    ),
  );
  return { enabled: true, calls };
}

export async function getCall(id: string): Promise<IncomingCall | null> {
  if (!(await isEnabled())) return null;
  const d = await Call.findOne({ id }).lean();
  if (!d) return null;
  return {
    id: d.id,
    phone: d.phone,
    at: d.at.toISOString(),
    test: !!d.test,
    caller: await lookupCaller(d.phone),
  };
}

/** Kartı bütün ekranlardan kaldırır (aynı numaranın önceki aramalarıyla birlikte). */
export async function handleCall(id: string): Promise<void> {
  await connectDB();
  const d = await Call.findOne({ id }).lean();
  if (!d) return;
  await Call.updateMany(
    { phone: d.phone, at: { $lte: d.at }, handledAt: { $exists: false } },
    { $set: { handledAt: new Date() } },
  );
  await signalChanged();
}

export async function readSettings(): Promise<AramaSettings> {
  const enabled = await isEnabled();
  const [app, devices, recent] = await Promise.all([
    apkInfo(),
    CallDevice.find().sort({ lastSeenAt: -1 }).lean(),
    Call.find().sort({ at: -1 }).limit(8).lean(),
  ]);
  return {
    enabled,
    app,
    devices: devices.map((d) => ({
      id: d.id,
      name: d.name,
      lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
    })),
    recent: recent.map((c) => ({ id: c.id, phone: c.phone, at: c.at.toISOString(), test: !!c.test })),
  };
}
