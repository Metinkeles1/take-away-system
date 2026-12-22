// Google Ads KÖPRÜ v2 — rakamları panele taşır, panelde ONAYLADIĞINIZ değişiklikleri uygular.
//
// Her saat:
//   1) Panele "ne yapayım?" diye sorar.
//   2) Panelde verilen talimatları uygular: kampanyayı durdur / başlat / günlük bütçeyi değiştir.
//      Bunların dışında hesapta HİÇBİR ŞEYİ değiştiremez.
//   3) Harcama, tıklama, arama rakamlarını ve kampanya durumlarını panele gönderir.
//
// Kurulum (bir kere):
//   1) Google Ads → Araçlar → Toplu işlemler → Komut Dosyaları → "Köprü"yü aç (yoksa + ile yeni).
//   2) İçindekileri sil, bu dosyanın tamamını yapıştır, kaydet.
//   3) "Yetkilendir" çıkarsa izin ver. Sonra "Çalıştır" ("Önizle" değil).
//   4) Günlükte "Tamam:" satırını gör. Listede "Sıklık" = "Saatlik" olsun.
//
// ANAHTAR gizlidir: kimseyle paylaşma, ekran görüntüsünde kapat.

const AYAR = {
  ADRES: 'https://PANEL-ADRESINIZ/api/ads/sync',
  ANAHTAR: 'ADS_INGEST_TOKEN-DEGERI',

  // false yaparsan panel sadece izler, hesapta hiçbir şey değiştiremez.
  YONETIM: true,

  // Panelden ne istenirse istensin günlük bütçe bunun üstüne ÇIKAMAZ (TL).
  EN_FAZLA_GUNLUK_BUTCE: 300,
};

function main() {
  const hesap = AdsApp.currentAccount();
  const accountId = hesap.getCustomerId();
  const onizleme = AdsApp.getExecutionInfo().isPreview();

  const plan = panel({ accountId, phase: 'start' });
  const kampanyalar = kampanyalariOku();

  const results = [];
  if (onizleme) {
    Logger.log(`Önizleme: ${plan.commands.length} talimat bekliyor, hiçbiri uygulanmadı.`);
  } else {
    for (const t of plan.commands) {
      const hata = uygula(t, kampanyalar);
      results.push({ id: t.id, ok: !hata, error: hata || undefined });
      Logger.log(`${hata ? 'YAPILAMADI' : 'Yapıldı'}: ${t.action} ${t.amount || ''} ${hata || ''}`);
    }
  }

  // Rakamlar okunamasa bile uygulanan talimatların sonucu panele ulaşmalı.
  let rows = [], actions = [], okumaHatasi = null;
  try {
    rows = rakamlariOku(hesap.getTimeZone(), plan.days);
    actions = islemleriOku(hesap.getTimeZone(), plan.days);
  } catch (e) {
    okumaHatasi = e;
  }

  const sonuc = panel({
    accountId,
    phase: 'finish',
    version: 2,
    canManage: AYAR.YONETIM,
    maxDailyBudget: AYAR.EN_FAZLA_GUNLUK_BUTCE,
    days: okumaHatasi ? 0 : plan.days,
    rows,
    actions,
    campaigns: kampanyalar.map(({ resourceName, budgetName, ...k }) => k),
    results,
  });
  if (okumaHatasi) throw okumaHatasi;
  Logger.log(`Tamam: ${plan.days} günlük ${sonuc.saved} satır, ${kampanyalar.length} kampanya, ${results.length} talimat.`);
}

function kampanyalariOku() {
  const liste = [];
  const it = AdsApp.search(`SELECT campaign.resource_name, campaign.id, campaign.name, campaign.status,
      campaign.advertising_channel_type, campaign.primary_status, campaign.primary_status_reasons,
      campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.explicitly_shared
      FROM campaign WHERE campaign.status != 'REMOVED'`);
  while (it.hasNext()) {
    const r = it.next(), c = r.campaign, b = r.campaignBudget || {};
    liste.push({
      id: String(c.id),
      name: c.name,
      status: c.status,
      type: c.advertisingChannelType,
      primaryStatus: c.primaryStatus || '',
      reasons: c.primaryStatusReasons || [],
      dailyBudget: Number(b.amountMicros || 0) / 1e6,
      budgetShared: b.explicitlyShared === true,
      resourceName: c.resourceName,
      budgetName: b.resourceName,
    });
  }
  return liste;
}

// Hata varsa açıklamasını, yoksa null döner.
function uygula(t, kampanyalar) {
  if (!AYAR.YONETIM) return 'Script içinde YONETIM kapalı';
  const k = kampanyalar.find((x) => x.id === t.campaignId);
  if (!k) return 'Kampanya bulunamadı';

  let islem;
  if (t.action === 'pause' || t.action === 'enable') {
    const status = t.action === 'pause' ? 'PAUSED' : 'ENABLED';
    islem = { campaignOperation: { update: { resourceName: k.resourceName, status }, updateMask: 'status' } };
  } else if (t.action === 'budget') {
    const tutar = Number(t.amount);
    if (!(tutar > 0)) return 'Geçersiz bütçe';
    if (tutar > AYAR.EN_FAZLA_GUNLUK_BUTCE) return `Script'teki üst sınır ${AYAR.EN_FAZLA_GUNLUK_BUTCE} TL`;
    if (k.budgetShared) return 'Bütçe başka kampanyalarla ortak';
    islem = {
      campaignBudgetOperation: {
        update: { resourceName: k.budgetName, amountMicros: Math.round(tutar * 1e6) },
        updateMask: 'amount_micros',
      },
    };
  } else {
    return 'Bilinmeyen talimat';
  }

  try {
    const s = AdsApp.mutate(islem);
    if (!s.isSuccessful()) return s.getErrorMessages().join(' | ') || 'Google kabul etmedi';
  } catch (e) {
    return String(e.message || e);
  }
  if (t.action === 'budget') k.dailyBudget = Number(t.amount);
  else k.status = t.action === 'pause' ? 'PAUSED' : 'ENABLED';
  return null;
}

function rakamlariOku(tz, gunSayisi) {
  const gun = (n) => Utilities.formatDate(new Date(Date.now() - n * 864e5), tz, 'yyyy-MM-dd');
  const rows = [];
  const it = AdsApp.search(`SELECT campaign.id, campaign.name, segments.date, segments.hour,
      metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.all_conversions
      FROM campaign WHERE campaign.status != 'REMOVED'
      AND segments.date BETWEEN '${gun(gunSayisi - 1)}' AND '${gun(0)}'`);
  while (it.hasNext()) {
    const r = it.next(), m = r.metrics;
    rows.push({
      campaignId: String(r.campaign.id),
      campaignName: r.campaign.name,
      date: r.segments.date,
      hour: Number(r.segments.hour),
      cost: Number(m.costMicros || 0) / 1e6,
      impressions: Number(m.impressions || 0),
      clicks: Number(m.clicks || 0),
      conversions: Number(m.conversions || 0),
      allConversions: Number(m.allConversions || 0),
    });
  }
  return rows;
}

// Reklamı görenler ne yaptı: arama, yol tarifi, menüye bakma… (gün gün)
function islemleriOku(tz, gunSayisi) {
  const gun = (n) => Utilities.formatDate(new Date(Date.now() - n * 864e5), tz, 'yyyy-MM-dd');
  const liste = [];
  const it = AdsApp.search(`SELECT campaign.id, segments.date, segments.conversion_action_name,
      segments.conversion_action_category, metrics.conversions, metrics.all_conversions
      FROM campaign WHERE campaign.status != 'REMOVED'
      AND segments.date BETWEEN '${gun(gunSayisi - 1)}' AND '${gun(0)}'`);
  while (it.hasNext()) {
    const r = it.next();
    liste.push({
      campaignId: String(r.campaign.id),
      date: r.segments.date,
      action: r.segments.conversionActionName,
      category: r.segments.conversionActionCategory,
      conversions: Number(r.metrics.conversions || 0),
      allConversions: Number(r.metrics.allConversions || 0),
    });
  }
  return liste;
}

function panel(govde) {
  const cevap = UrlFetchApp.fetch(AYAR.ADRES, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + AYAR.ANAHTAR },
    payload: JSON.stringify(govde),
    muteHttpExceptions: true,
  });
  const kod = cevap.getResponseCode(), metin = cevap.getContentText();
  if (kod !== 200) throw new Error(`Panel kabul etmedi (${kod}): ${metin.slice(0, 300)}`);
  return JSON.parse(metin);
}
