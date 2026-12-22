import { isOpenHour, totals } from "./metrics";
import type { AdCampaign, AdCommandView, AdDay, AdEffect, AdSettings, Advice, BridgeState } from "./types";

// "Şimdi ne yapmalıyım?" listesi. Her kural tek başına okunur; yeni öneri = yeni blok.
// Buradan hiçbir şey kendiliğinden uygulanmaz.

const tl = (n: number) => `₺${Math.round(n).toLocaleString("tr-TR")}`;

export interface AdviceInput {
  bridge: BridgeState;
  canManage: boolean;
  maxDailyBudget: number;
  campaigns: AdCampaign[];
  settings: AdSettings;
  /** Son 14 gün, eskiden yeniye (son eleman bugün). */
  recent: AdDay[];
  /** Son 14 günde dükkan saatine göre harcama. */
  recentHours: { hour: number; cost: number }[];
  monthCost: number;
  effect: AdEffect;
  commands: AdCommandView[];
}

const PROBLEM_REASONS: Record<string, string> = {
  HAS_ADS_DISAPPROVED: "Bazı reklamlar Google tarafından reddedilmiş",
  HAS_ASSET_GROUPS_DISAPPROVED: "Bazı reklam grupları Google tarafından reddedilmiş",
  BUDGET_MISCONFIGURED: "Bütçe ayarında hata var",
  BIDDING_STRATEGY_MISCONFIGURED: "Teklif ayarında hata var",
  CAMPAIGN_ENDED: "Kampanyanın bitiş tarihi geçmiş",
};

export function buildAdvice(i: AdviceInput): Advice[] {
  const out: Advice[] = [];
  const enabled = i.campaigns.filter((c) => c.status === "ENABLED");
  const main = enabled[0];
  const live = i.bridge === "ok";
  const week = totals(i.recent.slice(-7));
  const cap = i.settings.monthlyCap;
  const cmd = (c: AdCampaign, action: "pause" | "enable", label: string) =>
    i.canManage ? { campaignId: c.id, action, label } : undefined;

  if (i.bridge === "silent") {
    out.push({
      id: "bridge-silent",
      tone: "bad",
      title: "Google'dan haber gelmiyor",
      detail:
        "Köprü saatte bir gelmeliydi, 3 saatten uzun süredir gelmedi. Google Ads → Araçlar → Komut Dosyaları'nda \"Köprü\"nün sıklığı \"Saatlik\" mi ve hata vermiş mi bakın.",
    });
  }

  if (cap > 0 && i.monthCost >= cap) {
    out.push({
      id: "cap-full",
      tone: enabled.length ? "bad" : "info",
      title: `Bu ayın reklam sınırı doldu (${tl(i.monthCost)} / ${tl(cap)})`,
      detail: enabled.length
        ? i.canManage
          ? "Köprü bir sonraki gelişinde reklamı kendiliğinden durduracak."
          : "Panelden yönetim kapalı; reklamı Google Ads'ten elle durdurun."
        : "Reklam duruyor. Devam etmek isterseniz önce aylık sınırı yükseltin.",
      openSettings: true,
    });
  } else if (cap > 0 && i.monthCost >= cap * 0.8) {
    out.push({
      id: "cap-near",
      tone: "warn",
      title: `Aylık sınırın %${Math.round((i.monthCost / cap) * 100)}'i harcandı`,
      detail: `${tl(cap - i.monthCost)} kaldı. Sınır dolunca reklam ${i.canManage ? "kendiliğinden durur" : "için burada uyarı çıkar"}.`,
    });
  }

  if (live) {
    for (const c of enabled) {
      const reason = c.reasons.map((r) => PROBLEM_REASONS[r]).find(Boolean);
      if (reason) {
        out.push({
          id: `problem-${c.id}`,
          tone: "bad",
          title: reason,
          detail: `"${c.name}" kampanyası bu yüzden düzgün çalışmıyor. Google Ads'te kampanyayı açıp uyarıya bakın.`,
        });
      }
    }

    const last3 = i.recent.slice(-3);
    if (main && last3.every((d) => d.impressions === 0)) {
      out.push({
        id: "not-showing",
        tone: "warn",
        title: "Kampanya açık ama reklam gösterilmiyor",
        detail:
          "Son 3 günde hiç gösterim yok. En sık sebep hesapta bakiye kalmaması (Google Ads → Faturalandırma).",
      });
    }

    const pausedByRule = i.campaigns.find((c) => {
      const last = i.commands.find((x) => x.campaignId === c.id && x.status === "done" && x.action !== "budget");
      return c.status === "PAUSED" && last?.by === "rule" && last.action === "pause";
    });
    if (pausedByRule && (cap === 0 || i.monthCost < cap)) {
      out.push({
        id: "restart",
        tone: "info",
        title: "Reklam, aylık sınır yüzünden durdurulmuştu",
        detail: "Artık sınırın altındasınız. Kendiliğinden açılmaz; isterseniz başlatın.",
        command: cmd(pausedByRule, "enable", "Reklamı başlat"),
      });
    }
  }

  if (main && week.cost >= 300 && week.calls === 0) {
    out.push({
      id: "no-calls",
      tone: "bad",
      title: `Son 7 günde ${tl(week.cost)} gitti, hiç arama gelmedi`,
      detail: "Sebep bulunana kadar durdurmak en güvenlisi.",
      command: cmd(main, "pause", "Reklamı durdur"),
    });
  }

  const max = i.settings.maxCallCost;
  if (max > 0 && week.callCost !== null && week.calls >= 3 && week.callCost > max) {
    out.push({
      id: "call-expensive",
      tone: "warn",
      title: `Bir arama ${tl(week.callCost)}'ye geliyor (sınırınız ${tl(max)})`,
      detail: "Son 7 günün ortalaması. Birkaç gün daha böyle giderse reklamı durdurup kampanyayı düzeltmek gerekir.",
      command: main && cmd(main, "pause", "Reklamı durdur"),
    });
  }

  if (
    max > 0 && week.callCost !== null && week.calls >= 7 && week.callCost <= max * 0.7 &&
    main?.reasons.includes("BUDGET_CONSTRAINED") && !main.budgetShared && main.dailyBudget > 0
  ) {
    const amount = Math.min(Math.round((main.dailyBudget * 1.2) / 5) * 5, i.maxDailyBudget);
    if (amount > main.dailyBudget) {
      out.push({
        id: "budget-up",
        tone: "good",
        title: "Aramalar ucuz ve bütçe yetmiyor",
        detail: `Bir arama ${tl(week.callCost)}. Günlük bütçe ${tl(main.dailyBudget)} → ${tl(amount)} yapılabilir.`,
        command: i.canManage
          ? { campaignId: main.id, action: "budget", amount, label: `Bütçeyi ${tl(amount)} yap` }
          : undefined,
      });
    }
  }

  const { openHour, closeHour } = i.settings;
  const spent = i.recentHours.reduce((s, h) => s + h.cost, 0);
  const closed = i.recentHours
    .filter((h) => !isOpenHour(h.hour, openHour, closeHour % 24))
    .reduce((s, h) => s + h.cost, 0);
  if (closed > 50 && closed > spent * 0.05) {
    out.push({
      id: "closed-hours",
      tone: "warn",
      title: `Dükkan kapalıyken ${tl(closed)} harcanmış`,
      detail: `Son 14 günde, ${openHour}:00–${closeHour % 24 || 24}:00 dışında. Google Ads'te kampanyanın "Reklam zaman planı"nı kontrol edin.`,
    });
  }

  if (i.effect.verdict === "none" || i.effect.verdict === "negative") {
    out.push({
      id: "no-effect",
      tone: "warn",
      title: "Reklam toplam siparişte belirgin artış göstermiyor",
      detail:
        "Küçük bir katkı varsa bu kıyasta görünmez. Bütçeyi artırmadan önce kampanya türünü değiştirip 3-4 hafta denemek daha doğru.",
    });
  }

  const pmax = i.campaigns.find((c) => c.type === "PERFORMANCE_MAX");
  if (pmax) {
    out.push({
      id: "pmax",
      tone: "info",
      title: "Kampanya türü paranın nereye gittiğini az gösteriyor",
      detail: `"${pmax.name}" bir Performance Max kampanyası: reklamın nerede çıkacağını Google seçer. Telefon siparişi için "Arama" türünde, "arama" hedefli küçük bir kampanya daha kolay ölçülür.`,
    });
  }

  if (cap === 0) {
    out.push({
      id: "no-cap",
      tone: "info",
      title: "Aylık harcama sınırı koyun",
      detail: "Sınır dolunca reklam kendiliğinden durur; beklenmedik harcama olmaz.",
      openSettings: true,
    });
  }

  const order = { bad: 0, warn: 1, good: 2, info: 3 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}
