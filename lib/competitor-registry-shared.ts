/* ============================================================
 * lib/competitor-registry-shared.ts (v84 / FIX-BUILD)
 * ------------------------------------------------------------
 * ثابت‌ها و تایپ‌های «دفتر قیمت رقبا» — Client-safe (بدون db).
 * قبلاً این‌ها در lib/system-settings.ts کنار import های Prisma
 * بودند؛ کامپوننت‌های client (جدول مقایسهٔ قیمت و تب بازار سوپرادمین)
 * آنها را import می‌کردند و کل Prisma به باندل مرورگر کشیده می‌شد
 * (خطای build: .prisma/client/index-browser). حالا منبعِ مشترک اینجاست
 * و lib/system-settings فقط re-export می‌کند تا کدهای سرور دست‌نخورده
 * بمانند.
 * ============================================================ */

export type CompetitorRegistryId = "holoo" | "tadbir" | "sepidar";

/** برچسب فارسی هر رقیب — برای جدول /compare و ادیتور سوپرادمین */
export const COMPETITOR_REGISTRY_LABELS: Record<CompetitorRegistryId, string> = {
  holoo: "هلو",
  tadbir: "تدبیر",
  sepidar: "سپیدار",
};

/** یک ردیف قیمت رقیب — «استعلام دستی» مبنای ثبت است (عدد لایو نیست) */
export interface CompetitorPriceRow {
  competitor: CompetitorRegistryId;
  /** نام پلن/بستهٔ نزدیک به متن سازنده */
  planName: string;
  /** دورهٔ صورتحساب: سالانه / ماهانه / یک‌باره (لایسنس دائمی) */
  period: "year" | "month" | "once";
  /** قیمت به تومان */
  priceToman: number;
  /** یادداشت استعلام — مثلاً «شامل ارتقای سالانه» */
  note: string;
  /** تاریخ استعلام (ISO) */
  verifiedAt: string;
}

export interface CompetitorPricesSetting {
  /** آخرین به‌روزرسانی دفتر (ISO) — چیپ «آخرین به‌روزرسانی» صفحهٔ مقایسه */
  updatedAt: string;
  sources: CompetitorPriceRow[];
}

export const DEFAULT_COMPETITOR_PRICES: CompetitorPricesSetting = {
  updatedAt: "2026-09-01T10:00:00+03:30",
  sources: [
    {
      competitor: "holoo",
      planName: "هلو — لایسنس پایه (حسابداری + انبار + فروش)",
      period: "once",
      priceToman: 9_500_000,
      note: "استعلام دستی — لایسنس دائمی؛ ارتقای سالانه جداگانه محاسبه می‌شود",
      verifiedAt: "2026-09-01T10:00:00+03:30",
    },
    {
      competitor: "holoo",
      planName: "هلو — لایسنس کامل ماژولار (تولیدی + پیمانکاری + ارزی)",
      period: "once",
      priceToman: 45_000_000,
      note: "استعلام دستی — بسته به ماژول‌های انتخابی ۹ تا ۴۵ میلیون",
      verifiedAt: "2026-09-01T10:00:00+03:30",
    },
    {
      competitor: "tadbir",
      planName: "تدبیر — نسخهٔ استاندارد (دسکتاپ)",
      period: "year",
      priceToman: 15_000_000,
      note: "استعلام دستی — اشتراک سالانه با ماژول‌های پایه",
      verifiedAt: "2026-09-01T10:00:00+03:30",
    },
    {
      competitor: "tadbir",
      planName: "تدبیر — نسخهٔ سازمانی چندماژوله",
      period: "year",
      priceToman: 60_000_000,
      note: "استعلام دستی — بسته به ماژول ۱۵ تا ۶۰ میلیون",
      verifiedAt: "2026-09-01T10:00:00+03:30",
    },
    {
      competitor: "sepidar",
      planName: "سپیدار — ابری پایه (سالانه)",
      period: "year",
      priceToman: 12_000_000,
      note: "استعلام دستی — اشتراک ابری سالانه",
      verifiedAt: "2026-09-01T10:00:00+03:30",
    },
    {
      competitor: "sepidar",
      planName: "سپیدار — ابری پیشرفته (سالانه)",
      period: "year",
      priceToman: 55_000_000,
      note: "استعلام دستی — با ماژول‌های تولیدی/پیمانکاری؛ بسته به ماژول ۱۲ تا ۵۵ میلیون",
      verifiedAt: "2026-09-01T10:00:00+03:30",
    },
  ],
};

/** کانال‌های رسانه (پادکست/ویدیو) — تایپ client-safe (FIX-BUILD v84) */
export interface MediaChannelsSetting {
  /** شناسهٔ کانال یوتیوب — مثلاً UCxxxxxxxx؛ خالی = جای‌نگهدار «به‌زودی» */
  youtubeChannelId: string;
  /** نام کاربری آپارات — مثلاً hooshhesab؛ خالی = جای‌نگهدار «به‌زودی» */
  aparatUsername: string;
}
