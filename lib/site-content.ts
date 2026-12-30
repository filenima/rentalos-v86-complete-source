import { db } from "@/lib/db";
import { cacheGetOrSet, cacheDeleteByPrefix, CACHE_TTL } from "@/lib/cache";

// FIX-BUILD(v84): بخش‌های client-safe به lib/site-content-shared.ts منتقل شد
export * from "@/lib/site-content-shared";
import {
  DEFAULT_SITE_CONTENT,
  DEFAULT_SECTION_IDS,
  normalizeSiteContent,
  sanitizeCustomHtml,
  type SiteContentOverrides,
} from "@/lib/site-content-shared";

// ثابت‌های مشترک با بخش shared (تعریف در ماژول سروری برای توابع این فایل)
const CACHE_PREFIX = "site_content:";
const ROW_ID = "main";

export async function getSiteContent(): Promise<SiteContentOverrides> {
  return cacheGetOrSet(
    `${CACHE_PREFIX}main`,
    async () => {
      try {
        const row = await db.siteContent.findUnique({ where: { id: ROW_ID } });
        const parsed = row?.overrides ? JSON.parse(row.overrides) : null;
        const merged = normalizeSiteContent(parsed);
        // ادغام با پیش‌فرض‌ها: order خالی → ترتیب پیش‌فرض سکشن‌ها
        // (کلاینت با ترتیب کامل یا خالی هر دو درست کار می‌کند)
        if (merged.order.length === 0) {
          merged.order = [...DEFAULT_SECTION_IDS];
        }
        return merged;
      } catch {
        return { ...DEFAULT_SITE_CONTENT, order: [...DEFAULT_SECTION_IDS] };
      }
    },
    CACHE_TTL.MEDIUM
  );
}

/** ذخیره‌ی overrides (ردیف واحد، upsert) — فقط سوپرادمین */
export async function saveSiteContent(
  overrides: SiteContentOverrides,
  updatedBy?: string
): Promise<void> {
  await db.siteContent.upsert({
    where: { id: ROW_ID },
    update: { overrides: JSON.stringify(overrides), updatedBy: updatedBy ?? null },
    create: {
      id: ROW_ID,
      overrides: JSON.stringify(overrides),
      updatedBy: updatedBy ?? null,
    },
  });
  // باطل‌کردن کش تا تغییرات فوراً برای همه اعمال شود
  cacheDeleteByPrefix(CACHE_PREFIX);
}

/** بازنشانی به پیش‌فرض (حذف overrides) — فقط سوپرادمین */
export async function resetSiteContent(updatedBy?: string): Promise<void> {
  await saveSiteContent(DEFAULT_SITE_CONTENT, updatedBy);
}
