/* ============================================================
 * lib/seo/index-health-data.ts (v85 / ADMIN-INDEX)
 * ------------------------------------------------------------
 * دادهٔ تحلیل خروجی Google Search Console «Discovered – currently
 * not indexed» (اکسل آپلودشدهٔ مالک — ۲۹ دی ۱۴۰۵) به‌صورت ثابت
 * باندل‌شده برای تب «سلامت ایندکس» پنل سوپرادمین.
 * منبع: upload/https___ren.ofoghplus.ir_-Coverage-Drilldown-2026-12-29.xlsx
 * (۱۰۰۰ ردیف اول خروجی + شمارش کامل ۴۰۲۳ URL سایتemap)
 * ============================================================ */

export interface IndexHealthPattern {
  pattern: string;
  count: number;
  sharePct: number;
}

export interface IndexHealthIndustry {
  industry: string;
  cityPages: number;
}

export interface IndexHealthData {
  exportedAt: string;
  status: "discovered-not-indexed";
  affectedPages: number;
  firstSeen: string;
  lastCrawled: string;
  sitemapUrls: number;
  patterns: IndexHealthPattern[];
  industries: IndexHealthIndustry[];
  distinctCities: number;
  citiesWithIndustryPages: number;
  cityIndustryPages: number;
  rootCauses: { title: string; detail: string; fixedInV85: boolean }[];
}

export const INDEX_HEALTH: IndexHealthData = {
  exportedAt: "2026-12-29",
  status: "discovered-not-indexed",
  affectedPages: 4022,
  firstSeen: "2026-12-22",
  lastCrawled: "— ( هیچ صفحه‌ای خزیده نشده — 1970-01-01 در خروجی )",
  sitemapUrls: 4023,
  patterns: [
    { pattern: "cities/{city}/industries/{industry}", count: 794, sharePct: 79.4 },
    { pattern: "cities/{city}", count: 84, sharePct: 8.4 },
    { pattern: "blog/{slug}", count: 78, sharePct: 7.8 },
    { pattern: "glossary/{slug}", count: 10, sharePct: 1.0 },
    { pattern: "industries/{slug}", count: 8, sharePct: 0.8 },
    { pattern: "en/... (ستون‌های انگلیسی)", count: 6, sharePct: 0.6 },
    { pattern: "سایر (calculators/banks/seo/...)", count: 20, sharePct: 2.0 },
  ],
  industries: [
    { industry: "events (رویداد)", cityPages: 91 },
    { industry: "security (امنیت)", cityPages: 85 },
    { industry: "industrial (صنعتی)", cityPages: 83 },
    { industry: "medical (پزشکی)", cityPages: 83 },
    { industry: "decoration (دکور)", cityPages: 81 },
    { industry: "tents (چادر/سوله)", cityPages: 81 },
    { industry: "film (تصویری)", cityPages: 78 },
    { industry: "tools (ابزار)", cityPages: 77 },
    { industry: "power (تأسیسات)", cityPages: 72 },
    { industry: "construction (ساختمان)", cityPages: 63 },
  ],
  distinctCities: 307,
  citiesWithIndustryPages: 301,
  cityIndustryPages: 794,
  rootCauses: [
    {
      title: "سرور ناپایدار / تایم‌اوت خزش",
      detail:
        "تست زنده: از ۸ درخواست، ۴ تایم‌اوت (۲۵s). TTFB تا ۱۰ ثانیه و HTML تا ۵۷۵KB. گوگل URL را کشف می‌کند اما خزش را رها می‌کند — تعریف دقیق Discovered-not-indexed.",
      fixedInV85: false,
    },
    {
      title: "سرو با next dev",
      detail:
        "سرور با «next dev» (کامپایل لحظه‌ای، ~۲.۷GB رم) سرو می‌شد؛ روی لپ‌تاپ ضعیف OOM/ری‌استارت مکرر = پاسخ‌های ناتمام برای گوگل.",
      fixedInV85: false,
    },
    {
      title: "robots.txt مسیر /uploads/ را می‌بست",
      detail: "تصاویر هیرو/بلاگ برای خزنده ناخوانا بود — سیگنال کیفیت پایین.",
      fixedInV85: true,
    },
    {
      title: "سایتemap یکپارچهٔ ۷۴۱KB در هر درخواست",
      detail: "حالا ایندکس سبک + ۴ زیرسایتمپ کش‌شده (static/cities/blog/other).",
      fixedInV85: true,
    },
    {
      title: "صفحات SSG کامل در زمان build",
      detail:
        "۳۴۲ شهر × صنایع + ۲۹۴ وبلاگ در build رندر می‌شدند؛ به ISR (شهر ۲۴h / وبلاگ 6h) تغییر کرد تا build سریع و پاسخ‌ها کش‌شده باشند.",
      fixedInV85: true,
    },
    {
      title: "دیتابیس محلی خراب (database disk image is malformed)",
      detail: "از بکاپ سالم بازسازی شد + بازنویسی/تازه‌سازی وبلاگ‌ها روی کپی سالم اجرا شد.",
      fixedInV85: true,
    },
  ],
};
