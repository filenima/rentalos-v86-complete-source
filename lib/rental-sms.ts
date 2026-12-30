// FEAT-B — موتور پاسخ‌گوی خودکار پیامک (رزرو تجهیزات + تعمیرات)
// ---------------------------------------------------------------------------
// این ماژول «مخزن قالب‌ها + تریگرهای ارسال» است و از routeهای
//   POST /api/rental/reservations      (ثبت رزرو — DRAFT یا CONFIRMED)
//   PATCH /api/rental/reservations/[id] (گذار DRAFT → CONFIRMED با action=CONFIRM)
//   POST /api/rental/maintenance        (زمان‌بندی تعمیر/سرویس)
// به‌صورت fire-and-forget صدا زده می‌شود:
//   void sendReservationSms(...).catch(() => {})
//
// قواعد طلایی:
//  ۱) هرگز exception بیرون نمی‌دهد — همهٔ خطاها داخل try/catch با پیشوند [SMS]
//     لاگ می‌شوند؛ شکست پیامک هرگز جریان API را نمی‌شکند.
//  ۲) تنظیمات روشن/خاموش و قالب‌های سفارشی از SystemSettings با کلید
//     sms_auto_responder خوانده می‌شود (getSmsAutoResponderSettings).
//  ۳) ارسال واقعی از lib/sms-sender (پیکربندی DB-first: sms_settings → env → mock).
//
// واحد پول: مبالغ Reservation در DB به «ریال» ذخیره می‌شوند؛ در متن پیامک
// طبق عرف بازار به «تومان» (ریال ÷ ۱۰) با ارقام فارسی و جداکنندهٔ هزارگان
// نمایش داده می‌شوند (هم‌راستا با formatPrice(valueRial, "toman")).
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { sendSMS, isValidPhone } from "@/lib/sms-sender";
import {
  getSmsAutoResponderSettings,
  type SmsAutoResponderSettings,
} from "@/lib/system-settings";
import { toJalali, toPersianDigits, formatNumber } from "@/lib/persian";

// ─────────────────────────── قالب‌های پیش‌فرض ───────────────────────────
// جای‌نگهدارها: {{name}} {{code}} {{equipment}} {{startDate}} {{endDate}}
//               {{days}} {{total}} {{deposit}} — و برای تعمیرات: {{title}} {{date}} {{typeLabel}}
// قابل بازنویسی از sms_auto_responder.templates (کلیدهای reservationConfirmed /
// reservationDraft / maintenanceScheduled) — خالی یعنی همین پیش‌فرض‌ها.

export const RENTAL_SMS_DEFAULT_TEMPLATES = {
  reservationConfirmed: [
    "{{name}} عزیز، رزرو {{code}} برای {{equipment}} از تاریخ {{startDate}} تا {{endDate}} ({{days}} روز) تأیید شد.",
    "مبلغ اجاره: {{total}} تومان",
    "ودیعه: {{deposit}} تومان",
    "برای لغو یا تغییر تاریخ، با پشتیبانی تماس بگیرید.",
    "— رنتال",
  ].join("\n"),
  reservationDraft: [
    "{{name}} عزیز، پیش‌نویس رزرو {{code}} برای {{equipment}} از تاریخ {{startDate}} تا {{endDate}} ثبت شد.",
    "مبلغ اجاره: {{total}} تومان — ودیعه: {{deposit}} تومان",
    "این رزرو هنوز نهایی نشده است؛ پس از تأیید، پیامک تأیید جداگانه برای شما ارسال می‌شود.",
    "— رنتال",
  ].join("\n"),
  maintenanceScheduled: [
    "یادآوری تعمیرات رنتال — «{{title}}» برای {{equipment}} در تاریخ {{date}} زمان‌بندی شد.",
    "لطفاً برای هماهنگی سرویس و تحویل تجهیز اقدام فرمایید.",
    "— رنتال",
  ].join("\n"),
} as const;

const MAINTENANCE_TYPE_FA: Record<string, string> = {
  REPAIR: "تعمیر",
  SERVICE: "سرویس",
  INSPECTION: "بازرسی",
  DAMAGE_FIX: "ترمیم خسارت",
};

// ─────────────────────────── انواع داده ───────────────────────────

export interface ReservationSmsPayload {
  code: string; // RES-0001
  customerName: string;
  customerPhone?: string | null; // خالی → ارسال انجام نمی‌شود
  startDate: Date | string;
  endDate: Date | string;
  days: number;
  totalAmount: number; // ریال (در پیامک به تومان نمایش داده می‌شود)
  depositAmount: number; // ریال
  status: string; // DRAFT | CONFIRMED | ...
}

export interface MaintenanceSmsPayload {
  tenantId: string;
  title: string;
  type?: string | null; // REPAIR | SERVICE | INSPECTION | DAMAGE_FIX
  startDate: Date | string;
  endDate?: Date | string | null;
}

// ─────────────────────────── کمکی‌ها ───────────────────────────

/** رندر قالب: {{key}} → مقدار؛ جای‌نگهدار ناشناخته → «—» (الگوی sms-templates/preview) */
export function renderSmsTemplate(
  template: string,
  vars: Record<string, string>
): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : "—"
  );
}

/** تبدیل تاریخ به شمسی «۱۴۰۵/۰۸/۱۵» — ورودی نامعتبر → «—» */
function formatJalaliShort(value: Date | string | null | undefined): string {
  try {
    if (value == null) return "—";
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return "—";
    return toJalali(d);
  } catch {
    return "—";
  }
}

/** ریال DB → تومان با ارقام فارسی و جداکنندهٔ هزارگان (مطابق formatPrice(rial,"toman")) */
function formatTomanFromRial(rial: number | null | undefined): string {
  const safe = typeof rial === "number" && Number.isFinite(rial) ? rial : 0;
  return formatNumber(Math.trunc(Math.max(0, safe) / 10));
}

/** خواندن تنظیمات پاسخ‌گوی — هرگز throw نمی‌کند (خطای DB → پیش‌فرض‌های روشن) */
async function loadResponderSettings(): Promise<SmsAutoResponderSettings> {
  try {
    return await getSmsAutoResponderSettings();
  } catch {
    // readJsonSetting خودش fail-safe است؛ این گارد دفاع‌درعمق برای مطمئن‌بودن
    return {
      enabled: true,
      onReservationCreated: true,
      onReservationConfirmed: true,
      onMaintenanceScheduled: true,
      templates: {},
    };
  }
}

// ─────────────────────────── پیامک رزرو ───────────────────────────

/**
 * ارسال خودکار پیامک به مشتری هنگام ثبت/تأیید رزرو.
 * - status=CONFIRMED → قالب تأیید (فقط اگر onReservationConfirmed روشن باشد)
 * - status=DRAFT      → قالب ملایم «پیش‌نویس ثبت شد» (فقط اگر onReservationCreated روشن باشد)
 * - سایر وضعیت‌ها (ACTIVE/RETURNED/...) → ارسالی وجود ندارد
 * هرگز throw نمی‌کند.
 */
export async function sendReservationSms(
  reservation: ReservationSmsPayload,
  equipmentName?: string
): Promise<void> {
  try {
    const settings = await loadResponderSettings();
    if (!settings.enabled) return; // خاموشی کلید اصلی → هیچ پیامکی (سکوت)

    const isConfirmed = reservation.status === "CONFIRMED";
    const isDraft = reservation.status === "DRAFT";
    if (!isConfirmed && !isDraft) return;
    if (isConfirmed && !settings.onReservationConfirmed) return;
    if (isDraft && !settings.onReservationCreated) return;

    // شماره مشتری — بدون شماره معتبر، ارسال معنا ندارد
    const phone = (reservation.customerPhone || "").trim();
    if (!phone || !isValidPhone(phone)) {
      console.log(
        `[SMS] reservation ${reservation.code} (${reservation.status}): شماره مشتری خالی/نامعتبر است — ارسال انجام نشد`
      );
      return;
    }

    // قالب: override از تنظیمات وگرنه پیش‌فرض
    const template = isConfirmed
      ? settings.templates.reservationConfirmed || RENTAL_SMS_DEFAULT_TEMPLATES.reservationConfirmed
      : settings.templates.reservationDraft || RENTAL_SMS_DEFAULT_TEMPLATES.reservationDraft;

    const vars: Record<string, string> = {
      name: (reservation.customerName || "").trim() || "مشتری",
      code: reservation.code || "—",
      equipment: (equipmentName || "").trim() || "تجهیز",
      startDate: formatJalaliShort(reservation.startDate),
      endDate: formatJalaliShort(reservation.endDate),
      days: toPersianDigits(reservation.days || 1),
      total: formatTomanFromRial(reservation.totalAmount),
      deposit: formatTomanFromRial(reservation.depositAmount),
    };
    const message = renderSmsTemplate(template, vars);

    const result = await sendSMS({ to: phone, message });
    if (result.success) {
      console.log(
        `[SMS] reservation ${reservation.code} (${reservation.status}) → ${phone}: ارسال ${result.mock ? "mock" : result.provider} با موفقیت انجام شد`
      );
    } else {
      console.log(
        `[SMS] reservation ${reservation.code} (${reservation.status}) → ${phone}: ارسال ناموفق — ${result.error || "خطای ناشناخته"}`
      );
    }
  } catch (error) {
    // خطای هرگز نباید به route نشت کند
    console.log(
      `[SMS] reservation ${reservation?.code || "?"}: خطای داخلی — ${
        error instanceof Error ? error.message : "خطای ناشناخته"
      }`
    );
  }
}

// ─────────────────────────── پیامک تعمیرات ───────────────────────────

/**
 * ارسال خودکار پیامک هنگام «زمان‌بندی» تعمیر/سرویس (POST /api/rental/maintenance).
 *
 * نکتهٔ مدل داده: MaintenanceRecord فیلد مشتری ندارد (تعمیرات مربوط به خودِ
 * کسب‌وکار است، نه مشتری). Tenant هم فیلد تلفن مستقیمِ مدیر ندارد؛ نزدیک‌ترین
 * معادل «تلفن تماس» همان invoicePhone است (تلفن تماس کسب‌وکار روی فاکتور —
 * در عمل شمارهٔ مدیر/پشتیبان همان کسب‌وکار). بنابراین:
 *   گیرنده = tenant.invoicePhone (فقط اگر معتبر باشد)؛
 *   اگر خالی/نامعتبر بود → ارسال انجام نمی‌شود و فقط لاگ می‌شود.
 */
export async function sendMaintenanceSms(
  record: MaintenanceSmsPayload,
  equipmentName?: string
): Promise<void> {
  try {
    const settings = await loadResponderSettings();
    if (!settings.enabled || !settings.onMaintenanceScheduled) return;

    // گیرنده: تلفن تماس tenant (invoicePhone)
    let phone = "";
    try {
      const tenant = await db.tenant.findUnique({
        where: { id: record.tenantId },
        select: { invoicePhone: true },
      });
      phone = (tenant?.invoicePhone || "").trim();
    } catch {
      // خطای خواندن tenant → بدون گیرنده ادامه می‌دهیم تا لاگِ «بدون شماره» ثبت شود
    }
    if (!phone || !isValidPhone(phone)) {
      console.log(
        `[SMS] maintenance «${record.title}»: تلفن تماس کسب‌وکار (tenant.invoicePhone) خالی/نامعتبر است — ارسال انجام نشد`
      );
      return;
    }

    const template =
      settings.templates.maintenanceScheduled || RENTAL_SMS_DEFAULT_TEMPLATES.maintenanceScheduled;

    const vars: Record<string, string> = {
      title: (record.title || "").trim() || "سرویس",
      equipment: (equipmentName || "").trim() || "تجهیز",
      date: formatJalaliShort(record.startDate),
      typeLabel: MAINTENANCE_TYPE_FA[record.type || ""] || "تعمیر",
    };
    const message = renderSmsTemplate(template, vars);

    const result = await sendSMS({ to: phone, message });
    if (result.success) {
      console.log(
        `[SMS] maintenance «${record.title}» → ${phone}: ارسال ${result.mock ? "mock" : result.provider} با موفقیت انجام شد`
      );
    } else {
      console.log(
        `[SMS] maintenance «${record.title}» → ${phone}: ارسال ناموفق — ${result.error || "خطای ناشناخته"}`
      );
    }
  } catch (error) {
    console.log(
      `[SMS] maintenance «${record?.title || "?"}»: خطای داخلی — ${
        error instanceof Error ? error.message : "خطای ناشناخته"
      }`
    );
  }
}
