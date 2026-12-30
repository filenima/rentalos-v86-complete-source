// ============================================================
// lib/rental-insurance.ts — ماژول محاسبهٔ بیمهٔ اجارهٔ تجهیزات (FEAT-C)
//
// این فایل «client-safe» است: هیچ import سروری (db و…) ندارد و هم در
// کامپوننت‌های کلاینت (پیش‌نمایش زندهٔ حق بیمه در فرم رزرو) و هم در
// routeهای سروری (app/api/rental/insurance) استفاده می‌شود.
//
// مدل نرخ‌گذاری: حق بیمه = درصدِ پوشش × ارزش تجهیز (یک‌باره به ازای هر
// دورهٔ اجاره — مستقل از تعداد روز). مبالغ به «ریال» (Int) طبق قرارداد
// پروژه؛ نمایش در UI به تومان (÷۱۰).
// ============================================================

/** نوع پوشش بیمهٔ اجاره */
export type InsuranceCoverage = "basic" | "theft_damage" | "full";

/** ورودی محاسبهٔ بیمه */
export interface InsuranceQuoteInput {
  /** ارزش تجهیز (ریال) — مبنای درصد نرخ */
  equipmentValueRial: number;
  /** مدت اجاره (روز) — برای ثبت در جزئیات و سقف درآمد ازدست‌رفتهٔ پوشش کامل */
  days: number;
  /** نوع پوشش */
  coverage: InsuranceCoverage;
}

/**
 * تنظیمات نرخ بیمهٔ اجاره — قابل ویرایش از SystemSettings
 * (کلید rental_insurance_settings؛ پیش‌فرض‌ها در DEFAULT_INSURANCE_SETTINGS).
 */
export interface RentalInsuranceSettings {
  /** درصد پوشش پایه (از ارزش تجهیز — یک‌باره) */
  basicPct: number;
  /** درصد پوشش سرقت و خسارت */
  theftDamagePct: number;
  /** درصد پوشش کامل */
  fullPct: number;
  /** درصد فرانشیز (کسور بیمه‌گذار) پوشش پایه */
  basicDeductiblePct: number;
  /** درصد فرانشیز پوشش سرقت و خسارت */
  theftDamageDeductiblePct: number;
  /** درصد فرانشیز پوشش کامل */
  fullDeductiblePct: number;
  /** حداقل حق بیمه (ریال) */
  minPremiumRial: number;
  /** سقف حق بیمه (درصدی از ارزش تجهیز) */
  maxPctOfValue: number;
  /** نام بیمه‌گر/ارائه‌دهندهٔ پوشش */
  providerName: string;
}

/** پیش‌فرض‌های نرخ بیمهٔ اجاره — مبنای getRentalInsuranceSettings() */
export const DEFAULT_INSURANCE_SETTINGS: RentalInsuranceSettings = {
  basicPct: 0.3,
  theftDamagePct: 0.7,
  fullPct: 1.2,
  basicDeductiblePct: 10,
  theftDamageDeductiblePct: 5,
  fullDeductiblePct: 2,
  minPremiumRial: 500_000, // ۵۰٬۰۰۰ تومان
  maxPctOfValue: 5,
  providerName: "بیمهٔ اجارهٔ رنتال",
};

/** جزئیات پوشش اعمال‌شده روی یک استعلام */
export interface InsuranceBreakdown {
  /** عنوان فارسی پوشش — مثلاً «پوشش کامل» */
  coverageLabel: string;
  /** توضیح فارسی دامنهٔ پوشش */
  description: string;
  /** حق بیمهٔ نهایی (ریال) */
  premiumRial: number;
  /** درصد فرانشیز */
  deductiblePct: number;
}

/** خروجی استعلام بیمه (نوع سادهٔ قابل استفاده در کلاینت و سرور) */
export interface InsuranceQuote {
  /** حق بیمهٔ نهایی (ریال) — گردشده به نزدیک‌ترین ۱۰٬۰۰۰ ریال */
  premiumRial: number;
  /** درصد نرخ اعمال‌شده (از ارزش تجهیز — یک‌باره به ازای هر اجاره) */
  dailyPct: number;
  /** ارزش مبنای محاسبه (ریال) */
  equipmentValueRial: number;
  /** نوع پوشش */
  coverage: InsuranceCoverage;
  breakdown: InsuranceBreakdown;
}

/** برچسب فارسی پوشش‌ها — بدون بیمه در کلاینت با «none» جدا مدیریت می‌شود */
export const INSURANCE_COVERAGE_LABEL: Record<InsuranceCoverage, string> = {
  basic: "پایه",
  theft_damage: "سرقت و خسارت",
  full: "کامل",
};

/** توضیح فارسی دامنهٔ هر پوشش */
export const INSURANCE_COVERAGE_DESCRIPTION: Record<InsuranceCoverage, string> = {
  basic: "پوشش خرابی فنی غیرعمد تجهیز در دورهٔ اجاره",
  theft_damage:
    "سرقت تجهیز + خسارت فیزیکی و آسیب‌های واردشده در جابه‌جایی و فرابرد",
  full:
    "همهٔ پوشش‌های سرقت و خسارت + خسارت شخص ثالث + درآمد ازدست‌رفته تا سقف ۱۰ روز اجاره",
};

/** گرد کردن به نزدیک‌ترین ۱۰٬۰۰۰ ریال */
function roundTo10k(rial: number): number {
  return Math.round(rial / 10_000) * 10_000;
}

/**
 * محاسبهٔ حق بیمهٔ اجارهٔ تجهیزات.
 *
 * قواعد:
 *  ۱) نرخ = درصد پوشش × ارزش تجهیز (یک‌باره به ازای هر دورهٔ اجاره).
 *  ۲) گرد شدن به نزدیک‌ترین ۱۰٬۰۰۰ ریال.
 *  ۳) حداقل حق بیمه ۵۰۰٬۰۰۰ ریال (۵۰٬۰۰۰ تومان).
 *  ۴) سقف حق بیمه ۵٪ ارزش تجهیز (برای تجهیزهای بسیار ارزان سقف بر حداقل مقدم است).
 *  ۵) ارزش یا مدت غیرمثبت → حق بیمهٔ صفر (بدون پوشش قابل محاسبه).
 */
export function calculateInsuranceQuote(
  input: InsuranceQuoteInput,
  settings: RentalInsuranceSettings
): InsuranceQuote {
  const equipmentValueRial = Math.max(0, Math.trunc(Number(input.equipmentValueRial) || 0));
  const days = Math.max(0, Math.trunc(Number(input.days) || 0));
  const coverage = input.coverage;

  const pctByCoverage: Record<InsuranceCoverage, number> = {
    basic: settings.basicPct,
    theft_damage: settings.theftDamagePct,
    full: settings.fullPct,
  };
  const deductibleByCoverage: Record<InsuranceCoverage, number> = {
    basic: settings.basicDeductiblePct,
    theft_damage: settings.theftDamageDeductiblePct,
    full: settings.fullDeductiblePct,
  };

  const ratePct = Number(pctByCoverage[coverage]) || 0;
  const deductiblePct = Number(deductibleByCoverage[coverage]) || 0;

  // بدون ارزش یا مدت → پوششی محاسبه نمی‌شود
  if (equipmentValueRial <= 0 || days <= 0) {
    return {
      premiumRial: 0,
      dailyPct: ratePct,
      equipmentValueRial,
      coverage,
      breakdown: {
        coverageLabel: INSURANCE_COVERAGE_LABEL[coverage],
        description: INSURANCE_COVERAGE_DESCRIPTION[coverage],
        premiumRial: 0,
        deductiblePct,
      },
    };
  }

  // نرخ × ارزش (یک‌باره به ازای هر اجاره) + گرد شدن
  const raw = (equipmentValueRial * ratePct) / 100;
  const rounded = roundTo10k(raw);

  // سقف درصدی و کف ریالی — سقف برای تجهیز ارزان بر کف مقدم است
  const maxPremiumRial = Math.round((equipmentValueRial * (Number(settings.maxPctOfValue) || 0)) / 100);
  let premiumRial = Math.min(rounded, maxPremiumRial);
  const minPremiumRial = Math.max(0, Math.trunc(Number(settings.minPremiumRial) || 0));
  if (premiumRial < minPremiumRial) {
    premiumRial = Math.min(minPremiumRial, Math.max(premiumRial, maxPremiumRial));
  }
  premiumRial = Math.max(0, Math.trunc(premiumRial));

  return {
    premiumRial,
    dailyPct: ratePct,
    equipmentValueRial,
    coverage,
    breakdown: {
      coverageLabel: INSURANCE_COVERAGE_LABEL[coverage],
      description: INSURANCE_COVERAGE_DESCRIPTION[coverage],
      premiumRial,
      deductiblePct,
    },
  };
}
