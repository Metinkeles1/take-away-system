import { connectDB } from "@/lib/mongodb";
import AdHourlyStatModel from "@/models/AdHourlyStat";

// Reklam modülü — Google Ads köprü script'inden gelen saatlik rakamları kaydeder.
// Bu klasör (src/lib/ads) reklam mantığının tek yeridir; panelin geri kalanına dokunmaz.

export type AdHourlyRow = {
  campaignId: string;
  campaignName?: string;
  date: string; // YYYY-MM-DD
  hour: number; // 0-23
  cost: number;
  impressions: number;
  clicks: number;
  conversions: number;
  allConversions: number;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function clean(r: Partial<AdHourlyRow>): AdHourlyRow | null {
  const hour = Number(r.hour);
  if (!r.campaignId || !DATE_RE.test(String(r.date)) || !Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  return {
    campaignId: String(r.campaignId),
    campaignName: String(r.campaignName ?? "").slice(0, 200),
    date: String(r.date),
    hour,
    cost: num(r.cost),
    impressions: num(r.impressions),
    clicks: num(r.clicks),
    conversions: num(r.conversions),
    allConversions: num(r.allConversions),
  };
}

export async function ingestAdHourly(accountId: string, rows: Partial<AdHourlyRow>[]) {
  const valid = rows.map(clean).filter((r): r is AdHourlyRow => r !== null);
  if (!valid.length) return { saved: 0, ignored: rows.length };

  await connectDB();
  await AdHourlyStatModel.bulkWrite(
    valid.map((r) => ({
      updateOne: {
        filter: { accountId, campaignId: r.campaignId, date: r.date, hour: r.hour },
        update: { $set: { ...r, accountId } },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  return { saved: valid.length, ignored: rows.length - valid.length };
}
