"use client";

/* ============================================================
 * components/downloads/resumable-source-download.tsx (v84 / DL-3)
 * ============================================================
 * دانلود قطعه‌قطعهٔ «قابل ازسرگیری» بستهٔ سورس — پاسخ به خطای
 * «failed to download file»:
 *  • HEAD → حجم دقیق + ETag (پشتیبانی Range در /api/download-source/[file])
 *  • قطعه‌های ۲ مگابایتی، هر قطعه با Retry/Backoff (حداکثر ۵ بار)
 *  • توقف/ادامه، ادامه از آخرین قطعهٔ سالم پس از قطعی اینترنت
 *  • نمایش درصد، سرعت، زمان باقی‌مانده و تعداد قطعه
 *  • در پایان، Blob یکپارچه → دانلود مرورگر
 * ============================================================ */

import * as React from "react";
import { Download, Pause, Play, RotateCcw, ShieldCheck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

const CHUNK = 2 * 1024 * 1024; // ۲MB
const MAX_RETRY = 5;

interface Props {
  /** نام بسته — باید در whitelist مسیر دانلود باشد */
  file: string;
  /** کلید مالک (اختیاری) — از پنل سوپرادمین */
  ownerKey?: string;
  className?: string;
}

function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "۰ MB";
  const mb = n / (1024 * 1024);
  return `${mb.toLocaleString("fa-IR", { maximumFractionDigits: 1 })} MB`;
}

export function ResumableSourceDownload({ file, ownerKey, className }: Props) {
  const [size, setSize] = React.useState(0);
  const [eta, setEta] = React.useState("");
  const [done, setDone] = React.useState(0);
  const [totalChunks, setTotalChunks] = React.useState(0);
  const [running, setRunning] = React.useState(false);
  const [finished, setFinished] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [speed, setSpeed] = React.useState(0);
  const chunksRef = React.useRef<Map<number, ArrayBuffer>>(new Map());
  const abortRef = React.useRef<AbortController | null>(null);
  const startedAtRef = React.useRef(0);
  const bytesAtRef = React.useRef(0);

  const baseUrl = React.useMemo(() => {
    const u = new URL(`/api/download-source/${encodeURIComponent(file)}`, window.location.origin);
    if (ownerKey) u.searchParams.set("key", ownerKey);
    return u;
  }, [file, ownerKey]);

  const probe = React.useCallback(async () => {
    try {
      const res = await fetch(baseUrl.toString(), { method: "HEAD", cache: "no-store" });
      if (!res.ok) throw new Error(`پاسخ سرور: ${res.status}`);
      const len = Number(res.headers.get("content-length") || 0);
      if (!len) throw new Error("حجم فایل از سرور خوانده نشد");
      setSize(len);
      setTotalChunks(Math.ceil(len / CHUNK));
      setEta(res.headers.get("etag") || "");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "خطا در ارتباط با سرور");
    }
  }, [baseUrl]);

  React.useEffect(() => {
    probe();
    return () => abortRef.current?.abort();
  }, [probe]);

  const fetchChunk = React.useCallback(
    async (index: number, signal: AbortSignal): Promise<ArrayBuffer> => {
      const start = index * CHUNK;
      const end = Math.min(start + CHUNK - 1, size - 1);
      let lastErr: unknown = null;
      for (let attempt = 1; attempt <= MAX_RETRY; attempt += 1) {
        try {
          const res = await fetch(baseUrl.toString(), {
            headers: { Range: `bytes=${start}-${end}`, "If-Range": eta || "*" },
            cache: "no-store",
            signal,
          });
          if (res.status === 206 || res.status === 200) {
            const buf = await res.arrayBuffer();
            if (buf.byteLength !== end - start + 1) {
              throw new Error(`قطعهٔ ${index + 1} ناقص است (${buf.byteLength}/${end - start + 1})`);
            }
            return buf;
          }
          if (res.status === 401 || res.status === 403) {
            throw new Error("دسترسی مجاز نیست — کلید مالک را بررسی کنید");
          }
          if (res.status === 404) {
            throw new Error("بستهٔ سورس روی سرور یافت نشد (ENABLE_SOURCE_DOWNLOAD=1 لازم است)");
          }
          throw new Error(`HTTP ${res.status}`);
        } catch (e) {
          lastErr = e;
          if (signal.aborted) throw e;
          // Backoff نمایی: 0.5s, 1s, 2s, 4s, 8s
          await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error("خطای ناشناخته");
    },
    [baseUrl, eta, size]
  );

  const run = React.useCallback(async () => {
    if (!size) await probe();
    if (!size) return;
    setRunning(true);
    setError(null);
    setFinished(false);
    startedAtRef.current = Date.now();
    bytesAtRef.current = 0;
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      // ادامه از آخرین قطعهٔ سالم — قطعه‌های موجود دوباره دانلود نمی‌شوند
      for (let i = 0; i < totalChunks; i += 1) {
        if (chunksRef.current.has(i)) {
          setDone(i + 1);
          continue;
        }
        // eslint-disable-next-line no-await-in-loop
        const buf = await fetchChunk(i, controller.signal);
        chunksRef.current.set(i, buf);
        bytesAtRef.current += buf.byteLength;
        setDone(i + 1);
        const elapsed = (Date.now() - startedAtRef.current) / 1000;
        setSpeed(elapsed > 0 ? bytesAtRef.current / elapsed : 0);
      }

      const parts: ArrayBuffer[] = [];
      for (let i = 0; i < totalChunks; i += 1) {
        const b = chunksRef.current.get(i);
        if (b) parts.push(b);
      }
      const blob = new Blob(parts, { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setFinished(true);
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e instanceof Error ? e.message : "خطا در دانلود");
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }, [size, totalChunks, probe, fetchChunk, file]);

  const pause = () => {
    abortRef.current?.abort();
    setRunning(false);
  };

  const reset = () => {
    abortRef.current?.abort();
    chunksRef.current.clear();
    setDone(0);
    setFinished(false);
    setError(null);
    setSpeed(0);
  };

  const pct = size ? Math.min(100, Math.round((done / Math.max(1, totalChunks)) * 100)) : 0;

  return (
    <div className={className ?? ""} dir="rtl">
      <div className="rounded-2xl border border-border bg-card/70 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-extrabold">{file}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {size ? fmtBytes(size) : "در حال خواندن حجم…"} • {totalChunks || "—"} قطعهٔ ۲ مگابایتی
            </p>
          </div>
          <div className="flex items-center gap-2">
            {running ? (
              <Button type="button" variant="outline" size="sm" onClick={pause}>
                <Pause className="ml-1 h-4 w-4" />
                توقف
              </Button>
            ) : (
              <Button type="button" size="sm" onClick={run} disabled={!size || finished}>
                {done > 0 && !finished ? <Play className="ml-1 h-4 w-4" /> : <Download className="ml-1 h-4 w-4" />}
                {finished ? "دانلود شد" : done > 0 ? "ادامهٔ دانلود" : "دانلود قطعه‌قطعه"}
              </Button>
            )}
            {done > 0 && !running ? (
              <Button type="button" variant="ghost" size="sm" onClick={reset}>
                <RotateCcw className="ml-1 h-4 w-4" />
                شروع دوباره
              </Button>
            ) : null}
          </div>
        </div>

        <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-gradient-to-l from-emerald-500 to-teal-600 transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>
            {pct.toLocaleString("fa-IR")}٪ • {done.toLocaleString("fa-IR")} از {(totalChunks || 0).toLocaleString("fa-IR")} قطعه
          </span>
          <span>
            {speed > 0 ? `${fmtBytes(speed)}/ثانیه` : ""}
            {running ? " • در حال دریافت…" : ""}
          </span>
        </div>

        {error ? (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </p>
        ) : null}

        {finished ? (
          <p className="mt-3 flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="h-4 w-4" />
            فایل کامل دریافت شد — اگر دانلود خودکار شروع نشد، دوباره روی «دانلود قطعه‌قطعه» بزنید.
          </p>
        ) : null}

        {!size && !error ? (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            در حال اتصال به سرور…
          </p>
        ) : null}
      </div>
    </div>
  );
}
