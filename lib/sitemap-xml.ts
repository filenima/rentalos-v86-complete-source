import { promises as fsp } from "fs";
import * as path from "path";
import type { MetadataRoute } from "next";
import { cacheGet, cacheSet, cacheDeleteByPrefix } from "@/lib/cache";
import { getSiteUrl } from "@/lib/seo";
import { buildSitemapGroup, SITEMAP_GROUP_NAMES, type SitemapGroupName } from "@/lib/sitemap-data";

// ============================================================
// lib/sitemap-xml.ts — سروِ مطمئنِ sitemap برای GSC (SEO-SITEMAP)
// ============================================================
// مشکل: app/sitemap.ts نسخهٔ واحدِ ۷۴۱KB با ~۴ هزار URL را «در هر درخواست»
// از DB + دیتاست‌های بزرگ می‌ساخت (≈۷ ثانیه). سرور dev کم‌رم است و مکرر
// OOM-ری‌استارت می‌شود → گوگل بارها وسطِ تولیدِ سنگین به اتصالِ قطع‌شده/
// تایم‌اوت می‌خورد → خطای «Couldn't fetch» در Search Console.
//
// راه‌حل (این ماژول):
//  ۱) /sitemap.xml فقط یک «ایندکس» سبک (~۱KB) است که به ۴ زیرسایت‌مپ
//     /sitemaps/{static,cities,blog,other}.xml اشاره می‌کند (هر کدام «۹۰٪
//     کوچک‌تر» از فایل قبلی و مستقل از هم — شکستِ یکی بقیه را سالم نگه می‌دارد).
//  ۲) کش سه‌لایه: حافظه (همان store الگوی cacheGetOrSet در lib/cache.ts،
//     TTL ۶ ساعت) → دیسک (.next-cache/sitemaps — از ری‌استارتِ سرور جان به در می‌برد؛
//     درخواستِ اول پس از ری‌استارت به‌جای ۷ ثانیه، <100ms از دیسک جواب می‌گیرد)
//     → ساخت تازه (فقط وقتی هر دو سرد باشند).
//  ۳) single-flight: درخواست‌های هم‌زمانِ یک فایل در «یک» عملیات ساخت
//     شریک می‌شوند (بدون آن، رفرش هم‌زمان GSC + کاربر = دو ساخت سنگینِ
//     موازی روی سرور کم‌رم).
//  ۴) هرگز ۵۰۰ نده: اگر ساخت تازه شکست خورد (DB قطع و...)، آخرین نسخهٔ
//     دیسک حتی کهنه سرو می‌شود — گوگل ترجیح می‌دهد sitemapِ دیروز را بگیرد
//     تا خطا.
//  ۵) ابطال: invalidateSitemapCache() — کش حافظه پاک + «epoch» دیسک بامپ
//     می‌شود تا فایل‌های روی دیسک هم کهنه تلقی شوند؛ هنگام تغییر مقاله‌های
//     بلاگ صدا زده می‌شود (الگوی cacheDeleteByPrefix("blog:") در
//     lib/blog-scheduler.ts و مسیرهای ادمین بلاگ) + با الگوی موجود
//     lib/sitemap-ping.ts موتورها مطلع می‌شوند.
//
// نکتهٔ وایت‌لیبل: دامنه در متای دیسک ثبت می‌شود؛ تغییر دامنهٔ برندینگ از
// پنل سوپرادمین → کلید کشِ تازه → بازسازی با دامنهٔ جدید (بدون سرو کردن
// URLهای دامنهٔ قدیمی از کش).
//
// نکته: این ماژول عمداً هیچ وابستگی جدیدی ندارد (فقط node:fs/node:path) —
// سرور حافظهٔ محدود دارد.

export type SitemapKind = "index" | SitemapGroupName;

export interface SitemapPayload {
  /** سند XML کامل (ایندکس یا urlset) */
  xml: string;
  /** ISO زمان ساخت این نسخه */
  builtAt: string;
}

export interface SitemapResponse extends SitemapPayload {
  /** از کجا سرو شد — برای هدر دیباگ X-Sitemap-Source */
  source: "memory" | "disk" | "fresh" | "disk-stale";
}

/** TTL کش: ۶ ساعت — فرکانس منطقی تغییر محتوای بلاگ (انتشار روزانه/زمان‌بند) */
export const SITEMAP_TTL_MS = 6 * 60 * 60 * 1000;

/** هدر کش ایندکس — سبک است، تازگیِ بیشتر لازم است (۱ ساعت + ۱۲ ساعت SWR) */
export const SITEMAP_INDEX_CACHE_CONTROL = "public, max-age=3600, stale-while-revalidate=43200";
/** هدر کش زیرسایت‌مپ‌ها — هم‌قدم با TTL داخلی (۶ ساعت + ۲۴ ساعت SWR) */
export const SITEMAP_CHILD_CACHE_CONTROL = "public, max-age=21600, stale-while-revalidate=86400";

const MEM_PREFIX = "sitemap:xml:";
const DISK_ROOT = path.join(process.cwd(), ".next-cache", "sitemaps");
const META_FILE = "meta.json";

// ─── global single-flight + epoch (الگوی Prisma singleton در lib/db.ts) ───
// در dev هر route ماژول‌های خودش را جداگانه instantiate می‌کند — نگهداری
// روی globalThis تضمین می‌کند همهٔ مسیرها به همان Map و همان epoch پروسهٔ
// جریان برسند.
const globalForSitemap = globalThis as unknown as {
  __sitemapInflight?: Map<string, Promise<SitemapResponse>>;
  /** epoch جاری در حافظه — بامپِ فوریِ invalidateSitemapCache بدون انتظار برای نوشتن دیسک */
  __sitemapEpoch?: number;
};
const inflight: Map<string, Promise<SitemapResponse>> =
  globalForSitemap.__sitemapInflight ?? new Map<string, Promise<SitemapResponse>>();
globalForSitemap.__sitemapInflight = inflight;

/** epoch در حافظه (undefined = هنوز hydrate نشده — از دیسک خوانده می‌شود) */
function getMemoryEpoch(): number | undefined {
  return globalForSitemap.__sitemapEpoch;
}

function setMemoryEpoch(value: number): void {
  globalForSitemap.__sitemapEpoch = value;
}

// ─── متای دیسک ───
interface SitemapDiskMetaEntry {
  /** ISO زمان ساخت */
  at: string;
  /** epoch حاکم هنگام ساخت — بعد از invalidateSitemapCache دیگر معتبر نیست */
  epoch: number;
}
interface SitemapDiskMeta {
  /** شمارندهٔ ابطال — هر ابطال +۱؛ فایل فقط با epoch جاری «تازه» است */
  epoch: number;
  /** دامنه‌ای که فایل‌ها با آن ساخته شده‌اند (وایت‌لیبل) */
  domain: string;
  entries: Record<string, SitemapDiskMetaEntry>;
}

const EMPTY_META: SitemapDiskMeta = { epoch: 0, domain: "", entries: {} };

// صف نوشتن متا — خواندن-تغییر-نوشتنِ هم‌زمان نباید همدیگر را له کند
let metaQueue: Promise<void> = Promise.resolve();

function metaPath(): string {
  return path.join(DISK_ROOT, META_FILE);
}

function diskPath(kind: SitemapKind): string {
  return path.join(DISK_ROOT, `${kind}.xml`);
}

async function readMeta(): Promise<SitemapDiskMeta | null> {
  try {
    const raw = await fsp.readFile(metaPath(), "utf-8");
    const parsed = JSON.parse(raw) as Partial<SitemapDiskMeta>;
    if (typeof parsed?.epoch !== "number" || typeof parsed?.domain !== "string" || typeof parsed?.entries !== "object" || parsed.entries === null) {
      return null;
    }
    // hydrate کردن epoch حافظه از دیسک (بار اول) — پس از آن بامپ‌های
    // invalidate فوراً در حافظه دیده می‌شوند و نوشتن دیسک async پیش می‌رود
    if (getMemoryEpoch() === undefined) setMemoryEpoch(parsed.epoch);
    return parsed as SitemapDiskMeta;
  } catch {
    return null;
  }
}

/** به‌روزرسانی اتمیکِ صف‌شدهٔ متا — mutate روی یک کپی اجرا و نوشته می‌شود */
function updateMeta(mutate: (meta: SitemapDiskMeta) => void): Promise<void> {
  const job = metaQueue.then(async () => {
    const current = (await readMeta()) ?? { ...EMPTY_META, entries: {} };
    mutate(current);
    await fsp.mkdir(DISK_ROOT, { recursive: true });
    await fsp.writeFile(metaPath(), JSON.stringify(current), "utf-8");
  });
  // صف حتی اگر این job شکست خورد زنده بماند
  metaQueue = job.catch(() => undefined);
  return job;
}

// ─── سریال‌سازی XML ───

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** W3C datetime معتبر برای lastmod — NaN هرگز emit نمی‌شود */
function lastmodOf(date: Date | string | number | undefined | null): string | null {
  if (date == null) return null;
  const d = date instanceof Date ? date : new Date(date);
  const t = d.getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString();
}

/** urlset با پشتیبانی hreflang (xhtml:link alternate) — همان خروجی نسخهٔ قبلی */
export function buildUrlsetXml(entries: MetadataRoute.Sitemap): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  ];
  for (const entry of entries) {
    lines.push("<url>");
    lines.push(`<loc>${escapeXml(entry.url)}</loc>`);
    const lastmod = lastmodOf(entry.lastModified);
    if (lastmod) lines.push(`<lastmod>${lastmod}</lastmod>`);
    if (entry.changeFrequency) lines.push(`<changefreq>${entry.changeFrequency}</changefreq>`);
    if (entry.priority != null) lines.push(`<priority>${entry.priority}</priority>`);
    const languages = entry.alternates?.languages;
    if (languages) {
      // نوع Next برای مقدار زبان گسترده است (string | URL | آرایه | null) —
      // فقط رشته‌های غیرخالی xhtml:link می‌شوند؛ داده‌های ما همیشه رشته‌اند.
      for (const [lang, href] of Object.entries(languages)) {
        if (typeof href !== "string" || !href) continue;
        lines.push(
          `<xhtml:link rel="alternate" hreflang="${escapeXml(lang)}" href="${escapeXml(href)}"/>`
        );
      }
    }
    lines.push("</url>");
  }
  lines.push("</urlset>");
  return lines.join("\n");
}

/** sitemap index — فرزندان /sitemaps/{name}.xml با lastmod از متای دیسک */
export function buildIndexXml(siteUrl: string, children: { name: string; builtAt?: string }[]): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const child of children) {
    lines.push("<sitemap>");
    lines.push(`<loc>${escapeXml(`${siteUrl}/sitemaps/${child.name}.xml`)}</loc>`);
    if (child.builtAt) lines.push(`<lastmod>${child.builtAt}</lastmod>`);
    lines.push("</sitemap>");
  }
  lines.push("</sitemapindex>");
  return lines.join("\n");
}

/** مسیرهای نسبی فرزندانِ یک سند index — برای شمارش URL در پنل/ایجنت‌ها */
export function extractSitemapIndexChildPaths(indexXml: string): string[] {
  const paths: string[] = [];
  for (const match of indexXml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    try {
      paths.push(new URL(unescapeXml(match[1])).pathname);
    } catch {
      /* loc نامعتبر — نادیده */
    }
  }
  return paths;
}

// ─── خواندن/نوشتن دیسک ───

async function readDiskFile(kind: SitemapKind): Promise<string | null> {
  try {
    return await fsp.readFile(diskPath(kind), "utf-8");
  } catch {
    return null;
  }
}

/** فایل تازه؟ — دامنه و epoch باید با جاری (حافظه مقدم بر دیسک) بخوانند و سنِ آن < TTL باشد */
async function readDiskFresh(kind: SitemapKind, siteUrl: string): Promise<SitemapPayload | null> {
  const meta = await readMeta();
  if (!meta) return null;
  if (meta.domain !== siteUrl) return null;
  // epoch حافظه مقدم است — بامپِ فوریِ invalidate بدون انتظار برای نوشتن دیسک
  const effectiveEpoch = getMemoryEpoch() ?? meta.epoch;
  const entry = meta.entries[kind];
  if (!entry || entry.epoch !== effectiveEpoch) return null;
  const age = Date.now() - Date.parse(entry.at);
  if (!Number.isFinite(age) || age < 0 || age >= SITEMAP_TTL_MS) return null;
  const xml = await readDiskFile(kind);
  if (xml == null) return null;
  return { xml, builtAt: entry.at };
}

/** آخرین نسخهٔ دیسک بدون شرط تازگی — فقط برای fallback هنگام شکست ساخت */
async function readDiskAny(kind: SitemapKind, siteUrl: string): Promise<SitemapPayload | null> {
  const meta = await readMeta();
  // دامنهٔ متفاوت = URLهای دامنهٔ اشتباه — سرو نکن
  if (meta && meta.domain && meta.domain !== siteUrl) return null;
  const xml = await readDiskFile(kind);
  if (xml == null) return null;
  return { xml, builtAt: meta?.entries?.[kind]?.at ?? new Date().toISOString() };
}

async function writeDisk(kind: SitemapKind, payload: SitemapPayload, buildEpoch: number, siteUrl: string): Promise<void> {
  await fsp.mkdir(DISK_ROOT, { recursive: true });
  await fsp.writeFile(diskPath(kind), payload.xml, "utf-8");
  await updateMeta((meta) => {
    meta.domain = siteUrl;
    meta.entries[kind] = { at: payload.builtAt, epoch: buildEpoch };
  });
}

// ─── ساخت ───

async function peekEpoch(): Promise<number> {
  const memory = getMemoryEpoch();
  if (memory !== undefined) return memory;
  return (await readMeta())?.epoch ?? 0;
}

async function buildKind(kind: SitemapKind, siteUrl: string): Promise<SitemapPayload> {
  if (kind === "index") {
    // lastmod فرزندان از متای دیسک — فرزندی که هنوز ساخته نشده lastmod ندارد
    // (مجاز طبق پروتکل) و با prewarmAndRefreshIndex پس از این ساخت، نسخهٔ
    // دارای lastmod جایگزینش می‌شود.
    const meta = await readMeta();
    const effectiveEpoch = getMemoryEpoch() ?? meta?.epoch ?? 0;
    const children = SITEMAP_GROUP_NAMES.map((name) => {
      const entry = meta && meta.domain === siteUrl ? meta.entries[name] : undefined;
      const builtAt = entry && entry.epoch === effectiveEpoch ? entry.at : undefined;
      return { name, builtAt };
    });
    return { xml: buildIndexXml(siteUrl, children), builtAt: new Date().toISOString() };
  }
  const entries = await buildSitemapGroup(kind);
  return { xml: buildUrlsetXml(entries), builtAt: new Date().toISOString() };
}

/**
 * گرم‌کردن پس‌زمینهٔ زیرسایت‌مپ‌ها وقتی ایندکس تازه ساخته شد و سپس تازه‌سازی
 * ایندکس با lastmod فرزندان — گوگل بلافاصله بعد از ایندکس سراغ فرزندان
 * می‌آید؛ فراخوان دوباره وارد loadOrBuild("index") نمی‌شود → حلقه نمی‌سازد.
 */
function prewarmAndRefreshIndex(): void {
  void (async () => {
    try {
      await Promise.all(SITEMAP_GROUP_NAMES.map((name) => getSitemap(name)));
      const siteUrl = await getSiteUrl();
      const epoch = await peekEpoch();
      const payload = await buildKind("index", siteUrl);
      cacheSet(MEM_PREFIX + "index", payload, SITEMAP_TTL_MS);
      await writeDisk("index", payload, epoch, siteUrl);
    } catch {
      /* گرم‌کردن اختیاری است */
    }
  })();
}

async function loadOrBuild(kind: SitemapKind): Promise<SitemapResponse> {
  const siteUrl = await getSiteUrl();

  // ۱) دیسکِ تازه (رایج‌ترین حالت پس از ری‌استارت سرور)
  try {
    const disk = await readDiskFresh(kind, siteUrl);
    if (disk) {
      cacheSet(MEM_PREFIX + kind, disk, SITEMAP_TTL_MS);
      return { ...disk, source: "disk" };
    }
  } catch {
    /* دیسک اختیاری است */
  }

  // ۲) ساخت تازه — epoch ابتدای ساخت ثبت می‌شود تا اگر وسط ساخت ابطال شد،
  // خروجیِ ساخت با epoch کهنه نوشته نشود و در خواندنِ بعدی «کهنه» تلقی شود.
  // نوشتن دیسک await می‌شود (چند میلی‌ثانیه؛ FS لوکال) تا ترتیبِ متا برای
  // prewarmAndRefreshIndex قطعی باشد — خطای دیسک پاسخ را شکست نمی‌دهد.
  const buildEpoch = await peekEpoch();
  try {
    const payload = await buildKind(kind, siteUrl);
    cacheSet(MEM_PREFIX + kind, payload, SITEMAP_TTL_MS);
    try {
      await writeDisk(kind, payload, buildEpoch, siteUrl);
    } catch {
      /* نوشتن دیسک اختیاری است */
    }
    if (kind === "index") prewarmAndRefreshIndex();
    return { ...payload, source: "fresh" };
  } catch (err) {
    // ۳) هرگز به خزنده ۵xx نده — آخرین نسخهٔ دیسک حتی کهنه بهتر از خطاست
    try {
      const stale = await readDiskAny(kind, siteUrl);
      if (stale) {
        console.warn(`[sitemap] ساخت ${kind} شکست خورد — نسخهٔ کهنهٔ دیسک سرو شد`);
        return { ...stale, source: "disk-stale" };
      }
    } catch {
      /* fallback هم نبود */
    }
    throw err;
  }
}

/**
 * گرفتن سند sitemap (ایندکس یا زیرسایت‌مپ) با کش سه‌لایه و single-flight.
 * مسیرهای عمومی فقط از همین تابع سرو می‌کنند — هرگز مستقیم build نزنید.
 */
export async function getSitemap(kind: SitemapKind): Promise<SitemapResponse> {
  const memKey = MEM_PREFIX + kind;
  const cached = cacheGet<SitemapPayload>(memKey);
  if (cached) return { ...cached, source: "memory" };

  let pending = inflight.get(memKey);
  if (!pending) {
    pending = loadOrBuild(kind).finally(() => {
      inflight.delete(memKey);
    });
    inflight.set(memKey, pending);
  }
  return pending;
}

/**
 * ابطال کش sitemap — هنگام تغییر مجموعهٔ URLها (انتشار/حذف/ویرایش مقاله).
 *  - کش حافظه (پیشوند sitemap:xml:) پاک می‌شود (الگوی cacheDeleteByPrefix).
 *  - epoch دیسک بامپ می‌شود → فایل‌های دیسک «کهنه» می‌شوند اما برای
 *    fallback خطا باقی می‌مانند (حذف نمی‌شوند).
 *  - publishedCount > 0 → با الگوی موجود lib/sitemap-ping.ts موتورها از
 *    تغییر مطلع و رویداد در پنل ثبت می‌شود (fire-and-forget؛ مسیر انتشار
 *    هرگز به‌خاطر پینگ کند/شکست‌خورده نمی‌شود).
 */
export function invalidateSitemapCache(options?: { publishedCount?: number }): void {
  // ۱) حافظه
  cacheDeleteByPrefix(MEM_PREFIX);

  // ۲) epoch — بامپِ «فوری» در حافظه (درخواستِ هم‌زمان نسخهٔ باطل نگیرد)
  // + ماندگار روی دیسک (async) برای پس از ری‌استارت
  const nextEpoch = (getMemoryEpoch() ?? 0) + 1;
  setMemoryEpoch(nextEpoch);
  void updateMeta((meta) => {
    meta.epoch = nextEpoch;
  }).catch(() => {
    /* دیسک در دسترس نبود — کش حافظه کافی است */
  });

  // ۳) اطلاع‌رسانی بازسازی (الگوی lib/sitemap-ping.ts — فقط وقتی محتوای
  // جدیدی منتشر شده، نه برای هر ابطال ساختاری)
  const publishedCount = options?.publishedCount ?? 0;
  if (publishedCount > 0) {
    void (async () => {
      try {
        const { pingSitemapEngines } = await import("@/lib/sitemap-ping");
        await pingSitemapEngines(publishedCount);
      } catch {
        /* پینگ اختیاری است */
      }
    })();
  }
}
