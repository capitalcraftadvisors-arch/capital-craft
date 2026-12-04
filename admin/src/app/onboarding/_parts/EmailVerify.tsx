"use client";

// Onboarding Step 1 · verifying the contact email (migration 0149): "Send code"
// emails a 6-digit code; the right code saves the address as verified, and the
// email box shows a green tick. An EPC's own draft only (the team's on-behalf
// onboarding and a submitted profile skip it).

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/auth";
import { EMAIL_RE } from "@/lib/validators";

/** Same address, ignoring case and spaces. */
export const sameEmail = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The green tick inside the email box. */
export const VerifiedTick = (
  <span title="Verified" className="grid place-items-center w-6 h-6 rounded-full bg-cc-green text-white">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
    <span className="sr-only">Verified</span>
  </span>
);

async function post(body: Record<string, string>): Promise<string | null> {
  try {
    const res = await fetch("/api/epc/email-code", { method: "POST", headers: authHeaders({ "Content-Type": "application/json" }), body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    return res.ok && j?.ok ? null : (j?.error || `Something went wrong (HTTP ${res.status}).`);
  } catch (e) {
    return "Network error: " + (e as Error).message;
  }
}

export default function EmailVerify({ email, verified, onVerified }: {
  email: string;
  verified: string | null;
  onVerified: (email: string) => void;
}) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0); // seconds until "Resend"
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const addr = email.trim().toLowerCase();
  if (!EMAIL_RE.test(addr) || sameEmail(verified, addr)) return null;
  const sent = sentTo === addr;

  async function send() {
    setBusy("send"); setError(null);
    const e = await post({ action: "send", email: addr });
    setBusy(null);
    if (e) { setError(e); return; }
    setSentTo(addr); setCode(""); setWait(30);
  }
  async function verify() {
    if (code.length !== 6) { setError("Enter the 6-digit code."); return; }
    setBusy("verify"); setError(null);
    const e = await post({ action: "verify", email: addr, code });
    setBusy(null);
    if (e) { setError(e); return; }
    onVerified(addr);
  }

  return (
    <div className="mt-2 rounded-input border border-navy-line bg-navy-soft px-3 py-2.5">
      {!sent ? (
        <div className="flex items-center justify-between gap-3">
          <span className="text-[12.5px] text-text-mid">Verify this email to continue.</span>
          <button type="button" onClick={() => void send()} disabled={busy !== null}
            className="h-8 px-3 rounded-lg bg-navy text-white text-[12.5px] font-semibold hover:bg-navy-hover disabled:opacity-60">
            {busy === "send" ? "Sending…" : "Send code"}
          </button>
        </div>
      ) : (
        <>
          <p className="text-[12.5px] text-text-mid">Enter the 6-digit code sent to <b className="text-text">{addr}</b>.</p>
          <div className="mt-2 flex items-center gap-2">
            <input aria-label="Verification code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus
              value={code} placeholder="••••••"
              onChange={(e) => { setCode(e.target.value.replace(/\D/g, "")); setError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void verify(); } }}
              className="w-[7.5rem] rounded-lg border border-line bg-white px-3 py-2 text-[15px] font-semibold tracking-[0.3em] outline-none focus:border-navy" />
            <button type="button" onClick={() => void verify()} disabled={busy !== null}
              className="h-9 px-3.5 rounded-lg bg-navy text-white text-[13px] font-semibold hover:bg-navy-hover disabled:opacity-60">
              {busy === "verify" ? "Checking…" : "Verify"}
            </button>
            <button type="button" onClick={() => void send()} disabled={busy !== null || wait > 0}
              className="ml-auto text-[12.5px] font-semibold text-navy hover:underline disabled:text-text-muted disabled:no-underline">
              {wait > 0 ? `Resend in ${wait}s` : "Resend"}
            </button>
          </div>
        </>
      )}
      {error && <p role="alert" className="mt-1.5 text-[12px] text-red-600">{error}</p>}
    </div>
  );
}
