import type { MetadataRoute } from "next";
import { db } from "@/lib/db";
import { getSiteUrl } from "@/lib/seo";

// ============================================================
// lib/sitemap-data.ts — منبع واحد ساخت URLهای نقشهٔ سایت (رنتال)
// ============================================================
// SEO-SITEMAP (GSC reliability): این ماژول از app/sitemap.ts به lib منتقل شد.
// ساختار جدید سرو کردن sitemap:
//   /sitemap.xml          → app/sitemap.xml/route.ts — ایندکس (sitemap index)
//   /sitemaps/static.xml  ┐
//   /sitemaps/cities.xml  ├ app/sitemaps/[name]/route.ts — زیرسایت‌مپ‌ها
//   /sitemaps/blog.xml    │
//   /sitemaps/other.xml   ┘
// همهٔ مسیرها از lib/sitemap-xml.ts سرو می‌شوند: کش درون‌حافظه‌ای (۶ ساعت،
// الگوی cacheGetOrSet در lib/cache.ts) + کش دیسک (.next-cache/sitemaps) که
// پس از ری‌استارتِ سرور هم پاسخ <100ms می‌دهد — ریشهٔ خطای «Couldn't fetch»
// در GSC همین بود: تولید ۷ ثانیه‌ایِ هر درخواست روی سروری که مکرر OOM-ری‌استارت
// می‌شد. ابطال کش با invalidateSitemapCache (lib/sitemap-xml.ts) هنگام تغییر
// مقاله‌های بلاگ (الگوی cacheDeleteByPrefix("blog:")).
//
// این فایل فقط «لیست ورودی‌ها» را می‌سازد (دیتای خالص؛ بدون XML و بدون کش).
// getAllSitemapUrls همان لیست کاملِ قبلی app/sitemap.ts را برمی‌گرداند و برای
// هر مصرف داخلی دیگر در دسترس است. دیتاست‌های سنگین داخل سازندهٔ هر گروه
// dynamic-import می‌شوند تا ساخت blog.xml بار حافظهٔ دیتای شهرها را نیاورد
// (سرور dev حافظهٔ محدود دارد).
//
// نکته سئو (از نسخهٔ قبلی): lastModified صفحات غیر-بلاگ از new Date() به
// RELEASE_DATE ثابت تغییر کرده بود — تاریخ «همیشه امروز» سیگنال نامعتبر برای
// گوگل است. تاریخ واقعی ویرایش محتوا باید در همین ثابت به‌روزرسانی شود.
// نکته فنی: الگوی آدرس‌دهی ثابت‌ها (url با پیشوند SITE_URL) را تغییر ندهید —
// ایجنت تکنیکال سئو (app/api/platform/seo-agents) با شمارش همین الگوها تعداد
// صفحات ثابت را از سورس این فایل حدس می‌زند.

export type SitemapGroupName = "static" | "cities" | "blog" | "other";

/** ترتیب زیرسایت‌مپ‌ها در ایندکس — همان ترتیب SITEMAP_GROUP_NAMES پایین */
export const SITEMAP_GROUP_NAMES: readonly SitemapGroupName[] = ["static", "cities", "blog", "other"] as const;

export interface SitemapGroups {
  static: MetadataRoute.Sitemap;
  cities: MetadataRoute.Sitemap;
  blog: MetadataRoute.Sitemap;
  other: MetadataRoute.Sitemap;
}

// REBRAND(رنتال): تاریخ به‌روزرسانی عمومی سئو — راند بازطراحی دامنهٔ اجاره تجهیزات
// FIX(T5-SEO): بامپ پس از رفع اشاره‌های برند قدیمی «هوش حساب» در محتوای سئوی
// قابل‌مشاهده (h2 مقالهٔ ارزی/طلا + بریف‌های بانک موضوع) — lastmod باید ویرایش
// واقعی محتوا را بازتاب دهد.
// SEO-2 (Local-GEO/AI-SEO): بامپ پس از یونیک‌سازی پاراگراف آغازین ۲۰ شهر پایه
// (رفع الگوی doorway) + افزوده‌شدن دستهٔ «اجاره تجهیزات» به واژه‌نامه (۱۰ اصطلاح).
const RELEASE_DATE = new Date("2026-11-24"); // v2.2 — Local-GEO dedup + glossary rental terms
// Task 10 (SEO Squad — جلسهٔ ۲۰۲۶-۱۱-۳۰): تاریخ انتشار واقعی صفحات امروز —
// سرویس‌ها fa/en، شهرهای دیاسپورا EN و ۴ ماشین‌حساب جدید. RELEASE_DATE عمومی
// بامپ نشد چون سایر صفحات ثابت ویرایش محتوایی نداشتند (سیگنال lastmod جعلی نه).
const NEW_PAGES_DATE = new Date("2026-11-30");

// ─────────────────────────────────────────────────────────────
// گروه static — صفحات ثابت، سرویس‌ها و ماشین‌حساب‌ها
// ─────────────────────────────────────────────────────────────
async function buildStaticGroup(): Promise<MetadataRoute.Sitemap> {
  // Task 7-ج: دامنه از تنظیمات برندینگ سوپرادمین (وایت‌لیبل) — نه هاردکد.
  // کش ۵ دقیقه‌ای → ارزان؛ پس از تغییر دامنه در پنل، sitemap خودکار به‌روز می‌شود.
  const SITE_URL = await getSiteUrl();
  // FIX(SEO-v66): صفحات اختصاصی اصطلاحات واژه‌نامه — ۴۸ صفحهٔ دم‌بلند «چیست»
  const { glossaryTerms: GLOSSARY_TERMS } = await import("@/lib/glossary-data");

  // صفحات ثابت
  const staticPages: MetadataRoute.Sitemap = [
    {
      url: SITE_URL,
      lastModified: RELEASE_DATE,
      changeFrequency: "daily",
      priority: 1.0,
    },
    {
      url: `${SITE_URL}/blog`,
      lastModified: RELEASE_DATE,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      // FIX(7-FIX/entity-page): صفحهٔ موجودیت «درباره افق پلاس» — مقصد ارجاع
      // parentOrganization در اسکیمای Organization و لینک فوتر؛ برای رتبه‌گیری
      // برند «افق پلاس» / «نرم‌افزار حسابداری افق پلاس».
      url: `${SITE_URL}/ofogh-plus`,
      lastModified: RELEASE_DATE,
      changeFrequency: "monthly",
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/pricing`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/features`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/ecosystem`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    // صفحات لیست SEO
    {
      url: `${SITE_URL}/industries`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      // v86: صفحهٔ فهرست ویترینهای اجاره — ایندکس‌پذیر + ItemList
      url: `${SITE_URL}/shop`,
      lastModified: RELEASE_DATE,
      changeFrequency: "daily",
      priority: 0.8,
    },
    {
      // REBRAND(رنتال): صفحات بانکی — میراث دامنهٔ قبلی؛ اولویت پایین
      url: `${SITE_URL}/banks`,
      lastModified: RELEASE_DATE,
      changeFrequency: "monthly",
      priority: 0.4,
    },
    {
      // REBRAND(رنتال): مالیات برای شرکت‌های اجاره تجهیزات — اولویت پایین
      url: `${SITE_URL}/taxes`,
      lastModified: RELEASE_DATE,
      changeFrequency: "monthly",
      priority: 0.4,
    },
    {
      url: `${SITE_URL}/calculators`,
      lastModified: RELEASE_DATE,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      // REBRAND(رنتال): راهنمای صورتحساب الکترونیکی اجاره — اولویت پایین
      url: `${SITE_URL}/moadian-invoice`,
      lastModified: RELEASE_DATE,
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      // v23 — سنجش سلامت مالی شرکت اجاره‌ای (لیدمگنت ابزار رایگان)
      url: `${SITE_URL}/financial-health`,
      lastModified: RELEASE_DATE,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      // v24 — ماشین‌حساب بازگشت سرمایهٔ ناوگان اجاره (ROI) (لیدمگنت ابزار رایگان)
      url: `${SITE_URL}/roi-calculator`,
      lastModified: RELEASE_DATE,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      // v25 — مقایسهٔ پلن‌ها (لیدمگنت تصمیم خرید)
      url: `${SITE_URL}/compare-plans`,
      lastModified: RELEASE_DATE,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      // v27 — دایرکتوری ویجت‌های قابل embed برای شرکا
      url: `${SITE_URL}/widgets`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      // v29 — برنامهٔ شراکت (لیدمگنت جذب شرکا)
      url: `${SITE_URL}/partners`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      // نمایندگی شرکت‌های مشاور (خرید عمده لایسنس) — v75
      url: `${SITE_URL}/partners/agency`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/glossary`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    ...GLOSSARY_TERMS.map((t) => ({
      url: `${SITE_URL}/glossary/${t.slug}`,
      lastModified: RELEASE_DATE,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
    {
      url: `${SITE_URL}/cities`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/compare`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      // v34-5 (#15) — هاب پادکست و ویدیوهای کوتاه (مشتق از مقالات پیلار)
      url: `${SITE_URL}/podcasts`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      // E-E-A-T(v38) — تیم تحریریه (سیگنال YMYL برای گوگل)
      url: `${SITE_URL}/authors`,
      lastModified: RELEASE_DATE,
      changeFrequency: "monthly",
      priority: 0.7,
    },
    {
      // GEO(v38) — اتاق خبر (Digital PR؛ ارجاع رسانه‌ای)
      url: `${SITE_URL}/press`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.7,
    },
    {
      // GEO(v38) — گزارش‌های رایگان (لیدمگنت نرم بدون ایمیل)
      url: `${SITE_URL}/downloads`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/case-studies`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.7,
    },
    {
      url: `${SITE_URL}/tutorials`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.7,
    },
    {
      url: `${SITE_URL}/seo`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly",
      priority: 0.7,
    },
    {
      url: `${SITE_URL}/api-docs`,
      lastModified: RELEASE_DATE,
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      // FIX(SEO-1/sitemap-gap): /legal ایندکس‌پذیر است (robots: index,follow + canonical)
      // و از فوتر به آن لینک می‌شود — نبودش در sitemap یعنی کشف دیرتر و سیگنال
      // ناقص؛ با اولویت پایین (صفحهٔ حقوقی، ارزش رتبه‌گیری حداقلی) اضافه شد.
      url: `${SITE_URL}/legal`,
      lastModified: RELEASE_DATE,
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];

  // ─────────────────────────────────────────────────────────────
  // Task 10 (SEO Squad — ۲۰۲۶-۱۱-۳۰): صفحات افزوده‌شدهٔ امروز:
  // ۱) /services + ۴ زیرصفحه (fa) و /en/services + ۴ زیرصفحه (en)
  //    — hreflang دوسویه fa↔en + x-default، دقیقاً همان نگاشت
  //    generateMetadata خود صفحات (canonical خود + زبان مقابل).
  // ۲) ۴ ماشین‌حساب جدید زیر /calculators — همان الگوی /financial-health
  //    و /roi-calculator (ابزار لیدمگنت فعال): daily + 0.9.
  // هاب /calculators از قبل در staticPages موجود است (نیاز به تغییر نداشت).
  // ─────────────────────────────────────────────────────────────
  const SERVICE_SUBPAGES = ["web-design", "seo", "google-ads", "lead-generation"] as const;

  // هاب + ۴ زیرصفحهٔ فارسی سرویس (صفحات تبدیل/لید اصلی)
  const faServicePages: MetadataRoute.Sitemap = [
    {
      url: `${SITE_URL}/services`,
      lastModified: NEW_PAGES_DATE,
      changeFrequency: "weekly",
      priority: 0.9,
      alternates: {
        languages: {
          fa: `${SITE_URL}/services`,
          en: `${SITE_URL}/en/services`,
          "x-default": `${SITE_URL}/services`,
        },
      },
    },
    ...SERVICE_SUBPAGES.map((slug) => ({
      url: `${SITE_URL}/services/${slug}`,
      lastModified: NEW_PAGES_DATE,
      changeFrequency: "weekly" as const,
      priority: 0.8,
      alternates: {
        languages: {
          fa: `${SITE_URL}/services/${slug}`,
          en: `${SITE_URL}/en/services/${slug}`,
          "x-default": `${SITE_URL}/services/${slug}`,
        },
      },
    })),
  ];

  // هاب + ۴ زیرصفحهٔ انگلیسی — hreflang آینه‌ای با نسخهٔ فارسی
  const enServicePages: MetadataRoute.Sitemap = [
    {
      url: `${SITE_URL}/en/services`,
      lastModified: NEW_PAGES_DATE,
      changeFrequency: "weekly" as const,
      priority: 0.8,
      alternates: {
        languages: {
          fa: `${SITE_URL}/services`,
          en: `${SITE_URL}/en/services`,
          "x-default": `${SITE_URL}/services`,
        },
      },
    },
    ...SERVICE_SUBPAGES.map((slug) => ({
      url: `${SITE_URL}/en/services/${slug}`,
      lastModified: NEW_PAGES_DATE,
      changeFrequency: "weekly" as const,
      priority: 0.8,
      alternates: {
        languages: {
          fa: `${SITE_URL}/services/${slug}`,
          en: `${SITE_URL}/en/services/${slug}`,
          "x-default": `${SITE_URL}/services/${slug}`,
        },
      },
    })),
  ];

  // ۴ ماشین‌حساب جدید — الگوی مشابه /financial-health و /roi-calculator
  const NEW_CALCULATORS = ["rental-pricing", "google-ads-budget", "lead-value", "deposit", "rental-days"] as const;
  const newCalculatorPages: MetadataRoute.Sitemap = NEW_CALCULATORS.map((slug) => ({
    url: `${SITE_URL}/calculators/${slug}`,
    lastModified: NEW_PAGES_DATE,
    changeFrequency: "daily" as const,
    priority: 0.9,
  }));

  // TASK-C (SEO-AUDIT): ۳ ماشین‌حساب قدیمی — page.tsx دارند، ایندکس‌پذیرند
  // (robots: index,follow + self-canonical) و از هاب /calculators به آن‌ها
  // لینک داخلی می‌شود، اما از sitemap جا مانده بودند → کشف دیرتر + سیگنال
  // ناقص برای صفحات لیدمگنت فعال. با این تغییر هر ۸ زیرصفحهٔ ماشین‌حساب
  // پوشش داده می‌شود. نکته: /calculators/roi با /roi-calculator ابزارهای
  // متفاوتی‌اند (ROI تجهیزات در برابر ROI نرم‌افزار) و canonical مستقل دارند.
  const LEGACY_CALCULATORS = ["break-even", "depreciation", "roi"] as const;
  const legacyCalculatorPages: MetadataRoute.Sitemap = LEGACY_CALCULATORS.map((slug) => ({
    url: `${SITE_URL}/calculators/${slug}`,
    lastModified: RELEASE_DATE,
    changeFrequency: "daily" as const,
    priority: 0.9,
  }));

  return [
    ...staticPages,
    ...faServicePages,
    ...enServicePages,
    ...newCalculatorPages,
    ...legacyCalculatorPages,
  ];
}

// ─────────────────────────────────────────────────────────────
// گروه cities — صفحات شهری، ترکیب شهر×صنعت و شهرهای دیاسپورا (EN)
// ─────────────────────────────────────────────────────────────
async function buildCitiesGroup(): Promise<MetadataRoute.Sitemap> {
  const SITE_URL = await getSiteUrl();
  const { cities, industryInfos } = await import("@/lib/city-industry-data");
  // Task 10 (SEO Squad — جلسهٔ ۲۰۲۶-۱۱-۳۰): ۱۶ شهر دیاسپورای انگلیسی → /en/cities/{slug}
  const { EN_CITIES } = await import("@/lib/seo/en-cities");

  // صفحات شهری
  const cityPages: MetadataRoute.Sitemap = cities.map((city) => ({
    url: `${SITE_URL}/cities/${city.slug}`,
    lastModified: RELEASE_DATE,
    changeFrequency: "monthly" as const,
    priority: 0.7,
  }));

  // صفحات ترکیب شهر × صنعت (/cities/{city}/industries/{industry})
  const cityIndustryPages: MetadataRoute.Sitemap = cities.flatMap((city) =>
    industryInfos.map((ind) => ({
      url: `${SITE_URL}/cities/${city.slug}/industries/${ind.slug}`,
      lastModified: RELEASE_DATE,
      changeFrequency: "monthly" as const,
      priority: 0.5,
    }))
  );

  // Task 7-هـ (۵): صفحات شهر × صنعت × بانک (/cities/{city}/industries/{industry}/banks/{bank})
  // HUNTER-2(v2): این بخش ۴۰×۱۰×۱۲ = ۴۸۰۰ URL می‌شد و کل sitemap ≈ ۵۴۴۰ URL —
  // از سقف داخلی ۵۰۰۰ عبور می‌کرد. سقف سخت گوگل ۵۰هزار URL در هر فایل است.
  // FIX(SEO-2): ۴۸۰۰ صفحهٔ ترکیبی شهر×صنعت×بانک از sitemap حذف شد — ۹۴٪ کل
  // URLها بودند و بودجهٔ خزشِ ۲۳۵ پست ارزشمند بلاگ را می‌بلعیدند. صفحات
  // خودشان هنوز موجودند (ورودی داخلی)؛ فقط از ایندکس فعال خارج شدند.
  // (اگر روزی برگردند: بانک‌ها = فقط ۱۲ بانکی که هاب /banks/{slug} دارند.)
  const cityIndustryBankPages: MetadataRoute.Sitemap = [];

  // هاب + ۱۶ شهر دیاسپورا (EN) — بدون hreflang (طراحی عمدی؛ مخاطب متفاوت)
  const enCityPages: MetadataRoute.Sitemap = [
    {
      url: `${SITE_URL}/en/cities`,
      lastModified: NEW_PAGES_DATE,
      changeFrequency: "weekly" as const,
      priority: 0.8,
    },
    ...EN_CITIES.map((city) => ({
      url: `${SITE_URL}/en/cities/${city.slug}`,
      lastModified: NEW_PAGES_DATE,
      changeFrequency: "weekly" as const,
      priority: 0.7,
    })),
  ];

  return [...cityPages, ...cityIndustryPages, ...cityIndustryBankPages, ...enCityPages];
}

// ─────────────────────────────────────────────────────────────
// گروه blog — مقاله‌های منتشرشده (فارسی + ستون‌های انگلیسی)
// ─────────────────────────────────────────────────────────────
async function buildBlogGroup(): Promise<MetadataRoute.Sitemap> {
  const SITE_URL = await getSiteUrl();
  // Trick #14 (راند ۱۲): ۳ مقالهٔ ستون نسخهٔ انگلیسی دارند → sitemap + hreflang
  const { ENGLISH_PILLAR_SLUGS } = await import("@/lib/seo/english-pillars");

  // مقالات منتشرشده بلاگ — lastModified واقعی از updatedAt دیتابیس
  let blogPages: MetadataRoute.Sitemap = [];
  const englishSlugSet = new Set(ENGLISH_PILLAR_SLUGS);
  // updatedAt مقاله‌های فارسیِ ستون — منبع تازگی نسخهٔ انگلیسی (ترجمهٔ همان متن)
  const englishSourceDates = new Map<string, Date>();
  try {
    const posts = await db.blogPost.findMany({
      where: { status: "PUBLISHED" },
      select: { slug: true, updatedAt: true, canonicalUrl: true },
      orderBy: { publishedAt: "desc" },
    });
    // FIX(SEO-1/canonical-vs-sitemap): پست‌هایی که canonical بیرونی دارند (سیندیکیشن)
    // از sitemap حذف می‌شوند — گوگل توصیهٔ صریح دارد: URLای که کانونیکالش جای
    // دیگر است را در sitemap نیاورید (سیگنال متناقض + اتلاف بودجهٔ خزش).
    // self-canonical روی همین دامنه مشکلی ندارد و می‌ماند.
    const canonicalPosts = posts.filter(
      (p) =>
        !p.canonicalUrl || p.canonicalUrl === `${SITE_URL}/blog/${p.slug}` || p.canonicalUrl.startsWith(`${SITE_URL}/`)
    );
    blogPages = canonicalPosts.map((post) => {
      const entry: MetadataRoute.Sitemap[number] = {
        url: `${SITE_URL}/blog/${post.slug}`,
        lastModified: post.updatedAt,
        changeFrequency: "weekly" as const,
        priority: 0.7,
      };
      // hreflang دوسویه برای ۳ مقالهٔ ستونی — همان نگاشت app/blog/[slug]
      if (englishSlugSet.has(post.slug)) {
        entry.alternates = {
          languages: {
            fa: `${SITE_URL}/blog/${post.slug}`,
            en: `${SITE_URL}/en/blog/${post.slug}`,
            "x-default": `${SITE_URL}/blog/${post.slug}`,
          },
        };
        englishSourceDates.set(post.slug, post.updatedAt);
      }
      return entry;
    });
  } catch {
    // اگر دیتابیس در دسترس نبود، فقط صفحات ثابت را برگردان
  }

  // Trick #14 (راند ۱۲): خلاصه‌های انگلیسی ۳ مقالهٔ ستون — hreflang دوسویه
  // در sitemap (xhtml:link alternate). اولویت/تازگی هم‌تراز مقالات بلاگ:
  // priority 0.7 + weekly؛ lastModified = updatedAt نسخهٔ فارسی (منبع ترجمه).
  // R14-J3: هاب انگلیسی /en/blog (ایندکس‌پذیر، ۲۰۰) قبلاً در sitemap نبود —
  // گوگل فقط از لینک‌های ۳ مقالهٔ ستون می‌توانست آن را کشف کند؛ حالا صریح است.
  const englishBlogHub: MetadataRoute.Sitemap = [
    {
      url: `${SITE_URL}/en/blog`,
      lastModified: RELEASE_DATE,
      changeFrequency: "weekly" as const,
      priority: 0.6,
    },
  ];
  const englishBlogPages: MetadataRoute.Sitemap = ENGLISH_PILLAR_SLUGS.map((slug) => ({
    url: `${SITE_URL}/en/blog/${slug}`,
    lastModified: englishSourceDates.get(slug) ?? RELEASE_DATE,
    changeFrequency: "weekly" as const,
    priority: 0.7,
    alternates: {
      languages: {
        fa: `${SITE_URL}/blog/${slug}`,
        en: `${SITE_URL}/en/blog/${slug}`,
        "x-default": `${SITE_URL}/blog/${slug}`,
      },
    },
  }));

  return [...blogPages, ...englishBlogHub, ...englishBlogPages];
}

// ─────────────────────────────────────────────────────────────
// گروه other — اکوسیستم، صنایع، بانک/مالیات (میراث)، مقایسه،
// نمونه‌های موفق، آموزش، صفحات تخصصی SEO و فروشگاه‌های عمومی
// ─────────────────────────────────────────────────────────────
async function buildOtherGroup(): Promise<MetadataRoute.Sitemap> {
  const SITE_URL = await getSiteUrl();
  const { nobatimeTools } = await import("@/lib/nobatime-ecosystem-data");
  const { industries } = await import("@/lib/industry-data");
  const { banks } = await import("@/lib/bank-data");
  const { taxTypes } = await import("@/lib/tax-data");
  const { competitorAnalysis } = await import("@/lib/competitor-deep-analysis");
  const { caseStudies } = await import("@/lib/case-study-data");
  const { seoPages } = await import("@/lib/seo-pages-data");
  const { tutorials } = await import("@/lib/tutorial-data");

  // صفحات ابزارهای اکوسیستم (پویا از nobatimeTools)
  const ecosystemPages: MetadataRoute.Sitemap = nobatimeTools.map((tool) => ({
    url: `${SITE_URL}/ecosystem/${tool.slug}`,
    lastModified: RELEASE_DATE,
    changeFrequency: "weekly" as const,
    priority: 0.7,
  }));

  // صفحات صنایع
  const industryPages: MetadataRoute.Sitemap = industries.map((ind) => ({
    url: `${SITE_URL}/industries/${ind.slug}`,
    lastModified: RELEASE_DATE,
    changeFrequency: "monthly" as const,
    priority: 0.7,
  }));

  // صفحات پرسش‌های متداول هر صنعت (/industries/{slug}/faq)
  const industryFaqPages: MetadataRoute.Sitemap = industries.map((ind) => ({
    url: `${SITE_URL}/industries/${ind.slug}/faq`,
    lastModified: RELEASE_DATE,
    changeFrequency: "monthly" as const,
    priority: 0.6,
  }));

  // صفحات بانکی — میراث دامنهٔ قبلی (اولویت پایین برای رنتال)
  const bankPages: MetadataRoute.Sitemap = banks.map((bank) => ({
    url: `${SITE_URL}/banks/${bank.slug}`,
    lastModified: RELEASE_DATE,
    changeFrequency: "monthly" as const,
    priority: 0.4,
  }));

  // صفحات مالیاتی — مالیات برای شرکت‌های اجاره تجهیزات (اولویت پایین)
  const taxPages: MetadataRoute.Sitemap = taxTypes.map((tax) => ({
    url: `${SITE_URL}/taxes/${tax.slug}`,
    lastModified: RELEASE_DATE,
    changeFrequency: "monthly" as const,
    priority: 0.4,
  }));

  // صفحات مقایسه رقبا
  const comparePages: MetadataRoute.Sitemap = competitorAnalysis.map((comp) => ({
    url: `${SITE_URL}/compare/${comp.id}`,
    lastModified: RELEASE_DATE,
    changeFrequency: "monthly" as const,
    priority: 0.6,
  }));

  // صفحات نمونه‌های موفق
  const caseStudyPages: MetadataRoute.Sitemap = caseStudies.map((cs) => ({
    url: `${SITE_URL}/case-studies/${cs.slug}`,
    lastModified: RELEASE_DATE,
    changeFrequency: "monthly" as const,
    priority: 0.6,
  }));

  // صفحات آموزشی
  const tutorialPages: MetadataRoute.Sitemap = tutorials.map((tut) => ({
    url: `${SITE_URL}/tutorials/${tut.slug}`,
    lastModified: RELEASE_DATE,
    changeFrequency: "monthly" as const,
    priority: 0.6,
  }));

  // صفحات تخصصی SEO
  const seoPagesSitemap: MetadataRoute.Sitemap = seoPages.map((sp) => ({
    url: `${SITE_URL}/seo/${sp.slug}`,
    lastModified: RELEASE_DATE,
    changeFrequency: "monthly" as const,
    priority: 0.6,
  }));

  // R15-G (T2): صفحات عمومی فروشگاه‌ها (/shop/{slug}) — مدل Storefront از R15-C.
  // فقط فروشگاه‌های فعال (isActive) که صفحهٔ عمومی ایندکس‌پذیر دارند؛
  // غیرفعال‌ها 404/noindex هستند و نباید URL مرده در sitemap بیاوریم.
  // lastModified واقعی از updatedAt رکورد storefront.
  let storefrontPages: MetadataRoute.Sitemap = [];
  try {
    const storefronts = await db.storefront.findMany({
      where: { isActive: true },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
    });
    storefrontPages = storefronts.map((sf) => ({
      url: `${SITE_URL}/shop/${sf.slug}`,
      lastModified: sf.updatedAt,
      changeFrequency: "weekly" as const,
      priority: 0.6,
    }));
  } catch {
    // اگر مدل/جدول در دسترس نبود، بی‌خیال — صفحات ایستا کافی‌اند
  }

  return [
    ...ecosystemPages,
    ...industryPages,
    ...industryFaqPages,
    ...bankPages,
    ...taxPages,
    ...comparePages,
    ...caseStudyPages,
    ...tutorialPages,
    ...seoPagesSitemap,
    ...storefrontPages,
  ];
}

/** ساخت یک گروه مشخص — بدون بارگذاری دیتاست‌های گروه‌های دیگر */
export async function buildSitemapGroup(name: SitemapGroupName): Promise<MetadataRoute.Sitemap> {
  switch (name) {
    case "static":
      return buildStaticGroup();
    case "cities":
      return buildCitiesGroup();
    case "blog":
      return buildBlogGroup();
    case "other":
      return buildOtherGroup();
  }
}

/** ساخت همهٔ گروه‌ها — ترتیب متوالی (نه موازی) تا پیک حافظه در سرور کم‌رم کنترل بماند */
export async function buildSitemapGroups(): Promise<SitemapGroups> {
  const staticGroup = await buildStaticGroup();
  const citiesGroup = await buildCitiesGroup();
  const blogGroup = await buildBlogGroup();
  const otherGroup = await buildOtherGroup();
  return { static: staticGroup, cities: citiesGroup, blog: blogGroup, other: otherGroup };
}

/**
 * همان لیست کاملِ کاملِ نسخهٔ قبلی app/sitemap.ts — برای هر مصرف داخلی
 * (شمارش، ممیزی، پنل) در دسترس است. خروجی سرو‌شده در /sitemap.xml دیگر
 * این لیست نیست؛ ایندکس زیرسایت‌مپ‌هاست (lib/sitemap-xml.ts).
 */
export async function getAllSitemapUrls(): Promise<MetadataRoute.Sitemap> {
  const groups = await buildSitemapGroups();
  return [...groups.static, ...groups.cities, ...groups.blog, ...groups.other];
}
