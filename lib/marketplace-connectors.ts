// ============ Marketplace Connectors — FEAT-D (رنتال) ============
// کتابخانه سمت سرور برای اتصال به مارکت‌پلیس‌های دیجی‌کالا و باسلام.
//
// هدف: فروش یراق و قطعات از موجودی پلتفرم روی مارکت‌پلیس‌ها —
//   ۱) pushProduct       → ثبت/ارسال کالا به مارکت‌پلیس
//   ۲) updatePriceStock  → همگام‌سازی قیمت و موجودی
//   ۳) fetchOrders       → دریافت سفارش‌ها (نرمال‌شده به NormalizedOrder)
//
// قواعد مشترک هر دو کانکتور:
//   - Timeout هر درخواست: ۱۵ ثانیه (AbortController)
//   - یک Retry خودکار فقط برای خطای شبکه یا 5xx (با تأخیر ۶۰۰ms)
//   - پیام‌های خطا فارسی و قابل اقدام
//   - اعتبارنامه (apiKey) هرگز در لاگ/خطا ظاهر نمی‌شود — احراز هویت
//     همیشه از طریق هدر است، نه URL؛ بنابراین حتی wouldSend هم کلید ندارد.
//   - dryRun (پیش‌فرض true): هیچ درخواستی ارسال نمی‌شود؛ پاسخ شبیه‌سازی‌شده
//     موفق با فلگ dryRun: true و wouldSend (متد/آدرس/بدنه‌ای که «ارسال می‌شد»)
//     برمی‌گردد. برای fetchOrders در حالت dryRun، لیست سفارش‌ها خالی است تا
//     داده‌ی آزمایشی وارد دیتابیس نشود (مستند در گزارش FEAT-D).

import { decrypt } from "@/lib/crypto";

// ============ انواع عمومی ============

export interface NormalizedOrderItem {
  sku: string;
  title: string;
  qty: number;
  price: number; // ریال — واحد داخلی همه‌جای پلتفرم
}

export interface NormalizedOrder {
  externalId: string;
  items: NormalizedOrderItem[];
  customerName: string;
  customerPhone?: string;
  address?: string;
  status: string; // وضعیت در حروف بزرگ مارکت‌پلیس (NEW / PROCESSING / ...)
  orderedAt: string; // ISO
}

export interface ProductPayload {
  sku: string;
  title: string;
  price: number; // ریال
  stock: number;
  description?: string;
  imageUrl?: string;
  barcode?: string;
  category?: string;
}

/** چیزی که در حالت dryRun «ارسال می‌شد» — بدون هیچ اعتبارنامه‌ای. */
export interface WouldSend {
  method: string;
  url: string;
  body?: unknown;
}

export interface PushProductResult {
  sku: string;
  success: boolean;
  externalId?: string;
  error?: string;
  dryRun?: boolean;
  wouldSend?: WouldSend;
}

export interface UpdateResult {
  success: boolean;
  error?: string;
  dryRun?: boolean;
  wouldSend?: WouldSend;
}

export interface FetchOrdersResult {
  orders: NormalizedOrder[];
  nextCursor?: string;
  dryRun?: boolean;
  wouldSend?: WouldSend;
}

export interface MarketplaceConnector {
  readonly marketplace: "digikala" | "basalam";
  pushProduct(p: ProductPayload): Promise<PushProductResult>;
  updatePriceStock(sku: string, price: number, stock: number): Promise<UpdateResult>;
  fetchOrders(since?: string): Promise<FetchOrdersResult>;
}

export type MarketplaceId = "digikala" | "basalam";

export interface ConnectorConfig {
  apiKey: string;
  baseUrl?: string;
  dryRun: boolean;
}

// ============ کاتالوگ مارکت‌پلیس‌ها (برای UI و API) ============

export interface MarketplaceCatalogEntry {
  id: MarketplaceId;
  name: string; // فارسی
  nameEn: string;
  defaultBaseUrl: string;
  sandboxBaseUrl: string;
  docsHint: string; // راهنمای گرفتن کلید — فارسی
  supports: string[]; // قابلیت‌ها
}

export const MARKETPLACE_CATALOG: Record<MarketplaceId, MarketplaceCatalogEntry> = {
  digikala: {
    id: "digikala",
    name: "دیجی‌کالا",
    nameEn: "Digikala Seller API",
    defaultBaseUrl: "https://api.digikala.com/v1",
    sandboxBaseUrl: "https://sandbox-api.digikala.com/v1",
    docsHint: "کلید API (Token) از پنل فروشندگان دیجی‌کالا — بخش «تنظیمات developer» قابل دریافت است.",
    supports: ["push-products", "push-prices", "sync-orders"],
  },
  basalam: {
    id: "basalam",
    name: "باسلام",
    nameEn: "Basalam Partner API",
    defaultBaseUrl: "https://api.basalam.com",
    sandboxBaseUrl: "https://sandbox-api.basalam.com",
    docsHint: "کلید API (apikey) از پنل فروشندگان باسلام — بخش «وب‌سرویس‌ها» قابل دریافت است.",
    supports: ["push-products", "push-prices", "sync-orders"],
  },
};

/** پیشوند یکتا برای شماره فاکتور/کد طرف‌حساب سفارش‌های وارد‌شده. */
export const MARKETPLACE_PREFIX: Record<MarketplaceId, string> = {
  digikala: "DK",
  basalam: "BS",
};

/** نام فارسی برای پیام‌ها. */
export const MARKETPLACE_FA: Record<MarketplaceId, string> = {
  digikala: "دیجی‌کالا",
  basalam: "باسلام",
};

// ============ ماسک کردن کلید API (هرگز کلید خام برگردانده نمی‌شود) ============

export function maskApiKey(key: string): string {
  if (!key) return "";
  const tail = key.length <= 3 ? key : key.slice(-3);
  return `••••••${tail}`;
}

// ============ لایه HTTP مشترک ============

const HTTP_TIMEOUT_MS = 15_000; // ۱۵ ثانیه — طبق قرارداد FEAT-D
const RETRY_DELAY_MS = 600;

interface HttpOutcome {
  ok: boolean;
  status: number;
  body?: unknown;
  error?: string; // فارسی
}

function persianHttpError(
  marketplace: string,
  kind: "network" | "timeout" | "rejected" | "server",
  status?: number,
  detail?: string
): string {
  switch (kind) {
    case "timeout":
      return `مهلت پاسخ‌گویی ${marketplace} (۱۵ ثانیه) به پایان رسید؛ اتصال اینترنت یا آدرس پایه را بررسی کنید.`;
    case "network":
      return `ارتباط با ${marketplace} برقرار نشد؛ آدرس پایه و اتصال اینترنت را بررسی کنید.`;
    case "rejected":
      return `درخواست توسط ${marketplace} رد شد (کد ${status ?? "?"}${detail ? ` — ${detail}` : ""}). کلید API را بازبینی کنید.`;
    case "server":
      return `خطای سرور ${marketplace} (کد ${status ?? "?"}); پس از تلاش مجدد خودکار نیز برطرف نشد. لطفاً بعداً همگام‌سازی کنید.`;
  }
}

/** یک تلاش واحد با timeout — کلید/هدر هرگز لاگ نمی‌شود. */
async function requestOnce(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; body?: unknown; networkError?: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    let body: unknown;
    try {
      const text = await res.text();
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined; // بدنه غیر JSON — نادیده گرفته می‌شود
    }
    return { ok: res.ok, status: res.status, body };
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
    return {
      ok: false,
      status: 0,
      networkError: true,
      // timeout را از خطای شبکه جدا می‌کنیم تا پیام فارسی دقیق باشد
      body: { __timeout: isAbort },
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * درخواست با یک Retry روی خطای شبکه/5xx.
 * SECURITY: هیچ‌گاه هدرها یا apiKey در console/error قرار نمی‌گیرند؛
 * فقط وضعیت HTTP و پیام امن بدنه لاگ می‌شود.
 */
async function marketplaceRequest(
  marketplace: string,
  url: string,
  init: RequestInit
): Promise<HttpOutcome> {
  let last: Awaited<ReturnType<typeof requestOnce>>;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt === 1) {
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS)); // مکث کوتاه قبل از Retry
    }
    last = await requestOnce(url, init, HTTP_TIMEOUT_MS);

    const timedOut = Boolean((last.body as { __timeout?: boolean } | undefined)?.__timeout);
    if (last.ok) {
      return { ok: true, status: last.status, body: last.body };
    }
    // 4xx — Retry بی‌فایده است؛ فوراً برگرد
    if (last.status >= 400 && last.status < 500 && last.status !== 0) {
      const detail = extractApiMessage(last.body);
      const error = persianHttpError(marketplace, "rejected", last.status, detail);
      console.error(`[MKT] ${marketplace} rejected request (HTTP ${last.status})`); // بدون هدر/کلید
      return { ok: false, status: last.status, body: last.body, error };
    }
    // شبکه/timeout/5xx → تلاش بعدی (یا خروج از حلقه)
    if (attempt === 0) continue;
  }

  const timedOutFinal = Boolean((last!.body as { __timeout?: boolean } | undefined)?.__timeout);
  if (last!.status >= 500) {
    console.error(`[MKT] ${marketplace} server error (HTTP ${last!.status})`);
    return {
      ok: false,
      status: last!.status,
      body: last!.body,
      error: persianHttpError(marketplace, "server", last!.status),
    };
  }
  console.error(`[MKT] ${marketplace} network/timeout failure`); // بدون هدر/کلید
  return {
    ok: false,
    status: 0,
    error: timedOutFinal
      ? persianHttpError(marketplace, "timeout")
      : persianHttpError(marketplace, "network"),
  };
}

/** استخراج پیام خطای امن از بدنه پاسخ (message | error | detail). */
function extractApiMessage(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const rec = body as Record<string, unknown>;
  for (const k of ["message", "error", "detail"]) {
    const v = rec[k];
    if (typeof v === "string" && v.trim()) return v.slice(0, 160);
    if (v && typeof v === "object") {
      const inner = (v as Record<string, unknown>).message;
      if (typeof inner === "string" && inner.trim()) return inner.slice(0, 160);
    }
  }
  return undefined;
}

// ============ نرمال‌سازی پاسخ‌ها (best-effort) ============

/** استخراج آرایه از پاسخ‌های با ساختارهای متفاوت: data.orders | orders | items | results */
function pickList(root: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(root)) return root;
  if (!root || typeof root !== "object") return [];
  const rec = root as Record<string, unknown>;
  for (const k of keys) {
    const v = rec[k];
    if (Array.isArray(v)) return v;
    if (v && typeof v === "object") {
      const inner = v as Record<string, unknown>;
      for (const ik of keys) {
        if (Array.isArray(inner[ik])) return inner[ik] as unknown[];
      }
    }
  }
  return [];
}

function str(v: unknown): string {
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
}

function num(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return fallback;
}

function deepGet(rec: Record<string, unknown> | null | undefined, ...path: string[]): unknown {
  let cur: unknown = rec;
  for (const p of path) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

// ============ پاسخ dryRun مشترک ============

function dryPush(_config: ConnectorConfig, method: string, url: string, body?: unknown): { dryRun: true; wouldSend: WouldSend } {
  return { dryRun: true, wouldSend: { method, url, body } };
}

// ================================================================
//                     دیجی‌کالا — Digikala Seller API
// ================================================================
//
// فرض‌های API (اسناد عمومی Seller API دیجی‌کالا؛ با sandbox قابل جایگزینی است):
//   - احراز هویت: هدر Authorization: Bearer {apiKey}
//   - POST   /products                          → ایجاد محصول؛ پاسخ { data: { dkp } }
//     (dkp = شناسه محصول دیجی‌کالا؛ externalId همین مقدار است)
//   - PUT    /products/{sku}/price-stock        → به‌روزرسانی قیمت و موجودی با کلید SKU
//     بدنه { price, stock } — پاسخ 200/204
//   - GET    /orders?since=...&page=1&per_page=50&status=NEW,PROCESSING,SHIPPED
//     پاسخ { data: { orders: [...] } } — هر سفارش:
//     { id, status, created_at, customer: { name, phone, address },
//       items: [{ sku, title, quantity, price }] } — قیمت‌ها به ریال.
//   - واحد پول دیجی‌کالا: ریال (بدون تبدیل).

export function createDigikalaConnector(config: ConnectorConfig): MarketplaceConnector {
  const base = (config.baseUrl || MARKETPLACE_CATALOG.digikala.defaultBaseUrl).replace(/\/+$/, "");
  const authHeaders: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };

  return {
    marketplace: "digikala",

    async pushProduct(p) {
      const method = "POST";
      const url = `${base}/products`;
      // فرض: فیلدهای snake_case مطابق مستندات v1 — dkp در پاسخ
      const body = {
        sku: p.sku,
        title: p.title,
        price: p.price,
        stock: p.stock,
        description: p.description ?? "",
        image_url: p.imageUrl ?? "",
        barcode: p.barcode ?? "",
        category_title: p.category ?? "",
      };
      if (config.dryRun) {
        return { sku: p.sku, success: true, ...dryPush(config, method, url, body) };
      }
      const res = await marketplaceRequest("دیجی‌کالا", url, {
        method,
        headers: authHeaders,
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        return { sku: p.sku, success: false, error: res.error };
      }
      const dkp = deepGet(res.body as Record<string, unknown> | undefined, "data", "dkp")
        ?? deepGet(res.body as Record<string, unknown> | undefined, "data", "product_id")
        ?? deepGet(res.body as Record<string, unknown> | undefined, "dkp");
      return {
        sku: p.sku,
        success: true,
        externalId: dkp ? str(dkp) : undefined,
      };
    },

    async updatePriceStock(sku, price, stock) {
      const method = "PUT";
      const url = `${base}/products/${encodeURIComponent(sku)}/price-stock`;
      const body = { price, stock };
      if (config.dryRun) {
        return { success: true, ...dryPush(config, method, url, body) };
      }
      const res = await marketplaceRequest("دیجی‌کالا", url, {
        method,
        headers: authHeaders,
        body: JSON.stringify(body),
      });
      if (!res.ok) return { success: false, error: res.error };
      return { success: true };
    },

    async fetchOrders(since) {
      const method = "GET";
      const params = new URLSearchParams({
        page: "1",
        per_page: "50",
        status: "NEW,PROCESSING,SHIPPED,DELIVERED",
      });
      if (since) params.set("since", since);
      const url = `${base}/orders?${params.toString()}`;
      if (config.dryRun) {
        // حالت آزمایشی: هیچ سفارشی برنمی‌گردد تا داده‌ی آزمایشی وارد دیتابیس نشود
        return { orders: [], nextCursor: since, ...dryPush(config, method, url) };
      }
      const res = await marketplaceRequest("دیجی‌کالا", url, {
        method,
        headers: authHeaders,
      });
      if (!res.ok) return { orders: [], error: res.error } as FetchOrdersResult;
      const rawOrders = pickList(res.body, "orders", "items", "results", "data");
      const orders: NormalizedOrder[] = rawOrders.map((o) => {
        const rec = (o ?? {}) as Record<string, unknown>;
        const cust = (deepGet(rec, "customer") ?? rec) as Record<string, unknown>;
        const rawItems = pickList(rec.items, "order_items", "products");
        const items: NormalizedOrderItem[] = rawItems.map((it) => {
          const r = (it ?? {}) as Record<string, unknown>;
          return {
            sku: str(r.sku ?? r.product_sku ?? r.dkp ?? r.dkp_id),
            title: str(r.title ?? r.name ?? r.product_title),
            qty: num(r.quantity ?? r.qty ?? r.count, 1),
            price: num(r.price ?? r.unit_price ?? r.unitPrice), // ریال
          };
        });
        return {
          externalId: str(rec.id ?? rec.order_id ?? rec.dko),
          items,
          customerName: str(cust.name ?? cust.full_name ?? cust.customer_name) || "مشتری دیجی‌کالا",
          customerPhone: str(cust.phone ?? cust.mobile) || undefined,
          address: str(cust.address ?? cust.shipping_address) || undefined,
          status: str(rec.status ?? rec.order_status).toUpperCase() || "NEW",
          orderedAt: str(rec.created_at ?? rec.createdAt ?? rec.date) || new Date().toISOString(),
        };
      }).filter((o) => o.externalId);
      // دیجی‌کالا cursor برگرداند یا خودمان زمان حال را نشانه می‌گیریم
      const nextCursor = str(deepGet(res.body as Record<string, unknown> | undefined, "data", "next_cursor"))
        || new Date().toISOString();
      return { orders, nextCursor };
    },
  };
}

// ================================================================
//                        باسلام — Basalam Partner API
// ================================================================
//
// فرض‌های API (اسناد عمومی وب‌سرویس شرکای باسلام):
//   - احراز هویت: هدر apikey: {apiKey} (بدون Bearer)
//   - POST   /products                     → ایجاد محصول؛ پاسخ { id } یا { data: { id } }
//   - PATCH  /products/{sku}/inventory-price → به‌روزرسانی قیمت و موجودی
//     بدنه { price, quantity } — پاسخ 200/204
//   - GET    /orders?since=...&page=1&limit=50
//     پاسخ { data: { orders: [...] } } یا { orders: [...] } — هر سفارش:
//     { id, status, created_at, receiver: { name, phone, address },
//       items: [{ sku, title, quantity, price }] }.
//   - واحد پول باسلام: تومان — کانکتور هنگام نرمال‌سازی ×۱۰ می‌کند (تومان→ریال)
//     و هنگام ارسال قیمت ÷۱۰ (ریال→تومان). این تبدیل فقط همین‌جاست.

export function createBasalamConnector(config: ConnectorConfig): MarketplaceConnector {
  const base = (config.baseUrl || MARKETPLACE_CATALOG.basalam.defaultBaseUrl).replace(/\/+$/, "");
  const authHeaders: Record<string, string> = {
    apikey: config.apiKey,
    Accept: "application/json",
    "Content-Type": "application/json",
  };

  return {
    marketplace: "basalam",

    async pushProduct(p) {
      const method = "POST";
      const url = `${base}/products`;
      // ریال → تومان (÷۱۰) — واحد پول باسلام تومان است
      const body = {
        sku: p.sku,
        title: p.title,
        price: Math.round(p.price / 10),
        stock: p.stock,
        description: p.description ?? "",
        images: p.imageUrl ? [p.imageUrl] : [],
        barcode: p.barcode ?? "",
        category: p.category ?? "",
      };
      if (config.dryRun) {
        return { sku: p.sku, success: true, ...dryPush(config, method, url, body) };
      }
      const res = await marketplaceRequest("باسلام", url, {
        method,
        headers: authHeaders,
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        return { sku: p.sku, success: false, error: res.error };
      }
      const id =
        deepGet(res.body as Record<string, unknown> | undefined, "data", "id")
        ?? deepGet(res.body as Record<string, unknown> | undefined, "id")
        ?? deepGet(res.body as Record<string, unknown> | undefined, "data", "product_id");
      return {
        sku: p.sku,
        success: true,
        externalId: id ? str(id) : undefined,
      };
    },

    async updatePriceStock(sku, price, stock) {
      const method = "PATCH";
      const url = `${base}/products/${encodeURIComponent(sku)}/inventory-price`;
      // ریال → تومان (÷۱۰)
      const body = { price: Math.round(price / 10), quantity: stock };
      if (config.dryRun) {
        return { success: true, ...dryPush(config, method, url, body) };
      }
      const res = await marketplaceRequest("باسلام", url, {
        method,
        headers: authHeaders,
        body: JSON.stringify(body),
      });
      if (!res.ok) return { success: false, error: res.error };
      return { success: true };
    },

    async fetchOrders(since) {
      const method = "GET";
      const params = new URLSearchParams({ page: "1", limit: "50" });
      if (since) params.set("since", since);
      const url = `${base}/orders?${params.toString()}`;
      if (config.dryRun) {
        return { orders: [], nextCursor: since, ...dryPush(config, method, url) };
      }
      const res = await marketplaceRequest("باسلام", url, { method, headers: authHeaders });
      if (!res.ok) return { orders: [], error: res.error } as FetchOrdersResult;
      const rawOrders = pickList(res.body, "orders", "items", "results", "data");
      const orders: NormalizedOrder[] = rawOrders.map((o) => {
        const rec = (o ?? {}) as Record<string, unknown>;
        const cust = (deepGet(rec, "receiver") ?? deepGet(rec, "customer") ?? rec) as Record<string, unknown>;
        const rawItems = pickList(rec.items, "order_items", "products");
        const items: NormalizedOrderItem[] = rawItems.map((it) => {
          const r = (it ?? {}) as Record<string, unknown>;
          return {
            sku: str(r.sku ?? r.product_sku ?? r.nsp ?? r.product_id),
            title: str(r.title ?? r.name ?? r.product_title),
            qty: num(r.quantity ?? r.qty ?? r.count, 1),
            // تومان → ریال (×۱۰) — این تبدیل فقط در همین نرمال‌سازی انجام می‌شود
            price: num(r.price ?? r.unit_price ?? r.unitPrice) * 10,
          };
        });
        return {
          externalId: str(rec.id ?? rec.order_id ?? rec.orderId),
          items,
          customerName: str(cust.name ?? cust.full_name ?? cust.customer_name) || "مشتری باسلام",
          customerPhone: str(cust.phone ?? cust.mobile) || undefined,
          address: str(cust.address ?? cust.shipping_address) || undefined,
          status: str(rec.status ?? rec.order_status).toUpperCase() || "NEW",
          orderedAt: str(rec.created_at ?? rec.createdAt ?? rec.date) || new Date().toISOString(),
        };
      }).filter((o) => o.externalId);
      const nextCursor = str(deepGet(res.body as Record<string, unknown> | undefined, "data", "next_cursor"))
        || new Date().toISOString();
      return { orders, nextCursor };
    },
  };
}

// ============ کارخانه + بارگذاری از Integration ============

export function createConnector(marketplace: MarketplaceId, config: ConnectorConfig): MarketplaceConnector {
  return marketplace === "digikala"
    ? createDigikalaConnector(config)
    : createBasalamConnector(config);
}

/** ساختار JSON ذخیره‌شده در Integration.config (هم‌جنس با بقیه یکپارچگی‌های پلتفرم). */
export interface StoredConnectorConfig {
  apiKeyEnc?: string; // AES-256-GCM — هرگز خام برگردانده نمی‌شود
  baseUrl?: string;
  dryRun?: boolean;
  lastOrderCursor?: string; // ISO — مکث «دریافت سفارش‌ها» از این لحظه
  storeUrl?: string; // میراث مسیر عمومی config — حفظ می‌شود
  extra?: Record<string, unknown>;
}

/** بارگذاری اعتبارنامه از رکورد Integration — رمزگشایی با lib/crypto. */
export function loadConnectorConfig(
  marketplace: MarketplaceId,
  stored: StoredConnectorConfig | null | undefined
): { ok: true; config: ConnectorConfig } | { ok: false; reason: "no_key" | "bad_key" } {
  if (!stored?.apiKeyEnc) return { ok: false, reason: "no_key" };
  try {
    const apiKey = decrypt(stored.apiKeyEnc);
    if (!apiKey || !apiKey.trim()) return { ok: false, reason: "no_key" };
    return {
      ok: true,
      config: {
        apiKey,
        baseUrl: stored.baseUrl || undefined,
        // پیش‌فرض true — بدون عمد کاربر، هیچ درخواست واقعی ارسال نمی‌شود
        dryRun: stored.dryRun === undefined ? true : Boolean(stored.dryRun),
      },
    };
  } catch {
    return { ok: false, reason: "bad_key" };
  }
}
