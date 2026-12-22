import { isValidObjectId } from "mongoose";
import { connectDB } from "@/lib/mongodb";
import AdAccountModel from "@/models/AdAccount";
import AdCommandModel from "@/models/AdCommand";
import { applyMonthlyCap, expireOldCommands } from "./commands";
import { ingestAdActions, ingestAdHourly, type AdActionRow, type AdHourlyRow } from "./ingest";
import type { AdAction, AdCampaign } from "./types";

// Köprü script'iyle (extensions/google-ads/kopru.js) saatlik konuşma, iki adım:
//   start  → panel: "şu kadar günlük rakam gönder, şu talimatları uygula"
//   finish → script: rakamlar + kampanya durumları + talimat sonuçları

const HOUR = 60 * 60 * 1000;
const FULL_DAYS = 90; // ilk kurulum
const DEEP_DAYS = 30; // günde bir: Google geçmişi sonradan düzeltebiliyor
const QUICK_DAYS = 3;

const str = (v: unknown, max = 200) => String(v ?? "").slice(0, max);
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export async function startSync(accountId: string) {
  await connectDB();
  await expireOldCommands(accountId);
  await applyMonthlyCap(accountId);
  const [account, pending] = await Promise.all([
    AdAccountModel.findOne({ accountId }).lean(),
    AdCommandModel.find({ accountId, status: "pending" }).sort({ createdAt: 1 }).lean(),
  ]);
  const now = Date.now();
  const lastDeep = account?.lastDeepAt?.getTime();
  let days = QUICK_DAYS;
  if (!lastDeep || now - lastDeep > (DEEP_DAYS - 2) * 24 * HOUR) days = FULL_DAYS;
  else if (now - lastDeep > 20 * HOUR) days = DEEP_DAYS;
  return {
    days,
    commands: pending.map((c) => ({
      id: String(c._id),
      campaignId: c.campaignId,
      action: c.action as AdAction,
      amount: c.amount ?? undefined,
    })),
  };
}

export interface FinishBody {
  version?: number;
  canManage?: boolean;
  maxDailyBudget?: number;
  days?: number;
  rows?: Partial<AdHourlyRow>[];
  actions?: Partial<AdActionRow>[];
  campaigns?: Partial<AdCampaign>[];
  results?: { id?: string; ok?: boolean; error?: string }[];
}

export async function finishSync(accountId: string, body: FinishBody) {
  await connectDB();
  const now = new Date();

  // Önce talimat sonuçları: rakam kaydı hata verse bile yapılan değişikliğin izi kalsın.
  for (const r of body.results ?? []) {
    if (!isValidObjectId(r.id)) continue;
    await AdCommandModel.updateOne(
      { _id: r.id, accountId },
      {
        $set: {
          status: r.ok ? "done" : "failed",
          finishedAt: now,
          ...(r.ok ? {} : { error: str(r.error, 500) }),
        },
      },
    );
  }

  const saved = await ingestAdHourly(accountId, body.rows ?? []);
  await ingestAdActions(accountId, body.actions ?? []);
  const campaigns: AdCampaign[] = (body.campaigns ?? [])
    .filter((c) => c.id)
    .slice(0, 50)
    .map((c) => ({
      id: str(c.id, 40),
      name: str(c.name),
      status: str(c.status, 30),
      type: str(c.type, 40),
      primaryStatus: str(c.primaryStatus, 40),
      reasons: (Array.isArray(c.reasons) ? c.reasons : []).slice(0, 20).map((r) => str(r, 60)),
      dailyBudget: num(c.dailyBudget),
      budgetShared: c.budgetShared === true,
    }));

  await AdAccountModel.updateOne(
    { accountId },
    {
      $set: {
        lastSeenAt: now,
        campaignsAt: now,
        scriptVersion: num(body.version) || 2,
        canManage: body.canManage === true,
        maxDailyBudget: num(body.maxDailyBudget),
        campaigns,
        ...(num(body.days) >= DEEP_DAYS ? { lastDeepAt: now } : {}),
      },
    },
    { upsert: true },
  );
  return saved;
}

/** Eski köprü (v1) de "geldim" izi bıraksın; rakam olmadığında bile çalıştığı anlaşılır. */
export async function markSeen(accountId: string) {
  await connectDB();
  await AdAccountModel.updateOne({ accountId }, { $set: { lastSeenAt: new Date() } }, { upsert: true });
}
