// Server-only. A bank branch's name from its IFSC, for Credit Fair's bank
// details when the statement doesn't print the branch (23/12/2026). Looked up
// on the free public Razorpay IFSC directory: only the IFSC code is sent,
// nothing about the customer. Any failure (bad code, not found, slow, offline)
// answers null and the read carries on without it.

import { isValidIfsc } from "./doc-validation";
import { BRAND_MAX } from "./creditfair-fields";

export async function branchFromIfsc(ifsc: string, timeoutMs = 4000): Promise<string | null> {
  const code = String(ifsc ?? "").replace(/\s/g, "").toUpperCase();
  if (!isValidIfsc(code)) return null;
  try {
    const res = await fetch(`https://ifsc.razorpay.com/${encodeURIComponent(code)}`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const j = (await res.json().catch(() => null)) as { BRANCH?: unknown } | null;
    const branch = typeof j?.BRANCH === "string" ? j.BRANCH.replace(/\s+/g, " ").trim() : "";
    return branch ? branch.slice(0, BRAND_MAX) : null;
  } catch {
    return null;
  }
}
