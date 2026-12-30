"use client";

/* ============================================================
 * components/landing-v5/newsletter-form.tsx — فرم خبرنامهٔ فوتر
 * ------------------------------------------------------------
 * POST /api/newsletter/subscribe — { email, source }
 * tone="dark": روی پس‌زمینهٔ تیرهٔ فوتر لندینگ (پیش‌فرض)
 * tone="light": روی سطوح روشن
 * حالت‌های idle / sending / success / error با aria-live
 * ============================================================ */

import { useState } from "react";
import { CheckCircle2, Loader2, Mail, TriangleAlert } from "lucide-react";

type Tone = "dark" | "light";
type Status = "idle" | "sending" | "success" | "error";

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export function NewsletterForm({ tone = "dark" }: { tone?: Tone }) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [msg, setMsg] = useState("");

  const dark = tone === "dark";

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (status === "sending") return;
    if (!EMAIL_RE.test(email.trim())) {
      setMsg("ایمیل معتبر نیست؛ مثال: name@example.com");
      setStatus("error");
      return;
    }
    setStatus("sending");
    setMsg("");
    try {
      const res = await fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), source: "landing-footer" }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(data?.message || "خطا در ثبت ایمیل");
      setMsg(data?.message || "عضویت شما در خبرنامه ثبت شد ✓");
      setStatus("success");
      setEmail("");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "خطای شبکه؛ دوباره تلاش کنید.");
      setStatus("error");
    }
  }

  const wrapCls = dark ? "" : "";
  const inputCls = dark
    ? "h-10 w-full rounded-xl border border-white/15 bg-white/[0.07] px-3.5 pr-10 text-[12.5px] font-semibold text-white placeholder:text-white/40 outline-none transition-all focus:border-[var(--lnd-accent,#34d399)] focus:bg-white/[0.1] focus:ring-2 focus:ring-[var(--lnd-accent,#34d399)]/20"
    : "h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 pr-10 text-[12.5px] font-semibold text-slate-800 placeholder:text-slate-400 outline-none transition-all focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/15";
  const btnCls = dark
    ? "shrink-0 rounded-xl bg-[var(--lnd-accent,#34d399)] px-4 py-2 text-[12px] font-extrabold text-[#06281d] transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
    : "shrink-0 rounded-xl bg-emerald-600 px-4 py-2 text-[12px] font-extrabold text-white transition-all hover:bg-emerald-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60";

  return (
    <div dir="rtl" className={wrapCls}>
      <form onSubmit={handleSubmit} className="mt-3 flex items-center gap-2" noValidate>
        <div className="relative min-w-0 flex-1">
          <Mail
            className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 ${dark ? "text-white/35" : "text-slate-400"}`}
            aria-hidden="true"
          />
          <input
            type="email"
            inputMode="email"
            dir="ltr"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@email.com"
            aria-label="ایمیل برای عضویت در خبرنامه"
            className={inputCls}
            maxLength={120}
            disabled={status === "sending" || status === "success"}
            required
          />
        </div>
        <button type="submit" className={btnCls} disabled={status === "sending" || status === "success"}>
          {status === "sending" ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : status === "success" ? (
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          ) : (
            "عضویت"
          )}
        </button>
      </form>
      <p
        role={status === "error" ? "alert" : "status"}
        aria-live="polite"
        className={`mt-2 min-h-[16px] text-[11px] font-bold leading-5 ${
          status === "error"
            ? dark
              ? "text-red-300"
              : "text-red-600"
            : dark
              ? "text-[var(--lnd-footer-muted,#94a3b8)]"
              : "text-slate-500"
        }`}
      >
        {status === "error" ? (
          <span className="inline-flex items-center gap-1">
            <TriangleAlert className="h-3 w-3" aria-hidden="true" />
            {msg}
          </span>
        ) : (
          msg
        )}
      </p>
    </div>
  );
}

export default NewsletterForm;
