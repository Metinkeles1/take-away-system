import { isValidObjectId } from "mongoose";
import AdAccountModel from "@/models/AdAccount";
import AdCommandModel from "@/models/AdCommand";
import AdHourlyStatModel from "@/models/AdHourlyStat";
import { istanbulDateISO } from "@/lib/datetime";
import type { AdAction } from "./types";

// Reklam hesabına verilen talimatlar. Panel hesaba doğrudan dokunamaz: talimat
// burada bekler, köprü script'i saatte bir alıp uygular ve sonucunu yazar.

export const COMMAND_TTL_MS = 24 * 60 * 60 * 1000; // uygulanmayan talimat bir gün sonra düşer
const MIN_DAILY_BUDGET = 20;

type Result = { ok: true } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });

export async function monthCost(accountId: string): Promise<number> {
  const month = istanbulDateISO().slice(0, 7);
  const [row] = await AdHourlyStatModel.aggregate<{ cost: number }>([
    { $match: { accountId, date: { $gte: `${month}-01`, $lte: `${month}-31` } } },
    { $group: { _id: null, cost: { $sum: "$cost" } } },
  ]);
  return row?.cost ?? 0;
}

export async function expireOldCommands(accountId: string) {
  await AdCommandModel.updateMany(
    { accountId, status: "pending", createdAt: { $lt: new Date(Date.now() - COMMAND_TTL_MS) } },
    { $set: { status: "expired", finishedAt: new Date() } },
  );
}

/** Aynı konudaki (yayın durumu ya da bütçe) bekleyen eski talimatın yerine geçer. */
async function replacePending(accountId: string, campaignId: string, action: AdAction) {
  await AdCommandModel.updateMany(
    {
      accountId,
      campaignId,
      status: "pending",
      action: action === "budget" ? "budget" : { $in: ["pause", "enable"] },
    },
    { $set: { status: "cancelled", finishedAt: new Date() } },
  );
}

export async function createCommand(
  accountId: string,
  input: { campaignId: string; action: AdAction; amount?: number },
): Promise<Result> {
  const account = await AdAccountModel.findOne({ accountId }).lean();
  if (!account?.canManage) return fail("Panelden yönetim henüz açık değil");
  const c = account.campaigns.find((x) => x.id === input.campaignId);
  if (!c) return fail("Kampanya bulunamadı");

  let amount: number | undefined;
  if (input.action === "budget") {
    amount = Math.round(Number(input.amount));
    if (c.budgetShared) return fail("Bu bütçe başka kampanyalarla ortak; Google Ads'ten değiştirin");
    if (!c.dailyBudget) return fail("Bu kampanyanın günlük bütçesi yok");
    if (!Number.isFinite(amount) || amount < MIN_DAILY_BUDGET) {
      return fail(`Günlük bütçe en az ₺${MIN_DAILY_BUDGET} olmalı`);
    }
    if (amount > account.maxDailyBudget) {
      return fail(`Günlük bütçe en fazla ₺${account.maxDailyBudget} olabilir (güvenlik sınırı)`);
    }
  }
  const cap = account.settings?.monthlyCap ?? 0;
  if (input.action === "enable" && cap > 0 && (await monthCost(accountId)) >= cap) {
    return fail("Bu ayın sınırı dolu. Önce Ayarlar'dan aylık sınırı yükseltin");
  }

  await replacePending(accountId, c.id, input.action);
  await AdCommandModel.create({
    accountId,
    campaignId: c.id,
    campaignName: c.name,
    action: input.action,
    amount,
    before: input.action === "budget" ? String(c.dailyBudget) : c.status,
    by: "panel",
  });
  return { ok: true };
}

export async function cancelCommand(accountId: string, id: string): Promise<Result> {
  if (!isValidObjectId(id)) return fail("Talimat bulunamadı");
  const r = await AdCommandModel.updateOne(
    { _id: id, accountId, status: "pending" },
    { $set: { status: "cancelled", finishedAt: new Date() } },
  );
  return r.modifiedCount ? { ok: true } : fail("Talimat zaten uygulanmış");
}

/** Tek otomatik kural: aylık sınır dolduysa açık kampanyaları durdur. */
export async function applyMonthlyCap(accountId: string) {
  const account = await AdAccountModel.findOne({ accountId }).lean();
  const cap = account?.settings?.monthlyCap ?? 0;
  if (!account?.canManage || cap <= 0) return;
  const enabled = account.campaigns.filter((c) => c.status === "ENABLED");
  if (!enabled.length || (await monthCost(accountId)) < cap) return;
  for (const c of enabled) {
    await replacePending(accountId, c.id, "pause");
    await AdCommandModel.create({
      accountId,
      campaignId: c.id,
      campaignName: c.name,
      action: "pause",
      before: c.status,
      by: "rule",
      reason: `Aylık sınır doldu (₺${cap.toLocaleString("tr-TR")})`,
    });
  }
}
