// POST /api/epc/email-code
//   { action: "send",   email }        → emails a 6-digit code to verify the address
//   { action: "verify", email, code }  → saves the address as verified when the code is right
//
// Onboarding Step 1 (migration 0149). The EPC owner's own draft login only; the
// database keeps the code (as an HMAC), its 10 minutes, 5 tries and the send limits.

import { NextRequest, NextResponse } from "next/server";
import { err, dbAs, requireLogin } from "@/lib/api";
import { EMAIL_RE } from "@/lib/validators";
import { emailCodeHash, newEmailCode, sendEmailCode } from "@/lib/onboarding-mail";
import { mailConfigured } from "@/lib/mailer";
import { errText } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEND_SAYS: Record<string, [string, number]> = {
  wait: ["Please wait a few seconds before asking for another code.", 429],
  limit: ["Too many codes asked for. Please try again in an hour.", 429],
  not_draft: ["Your profile is already submitted.", 409],
};
const CHECK_SAYS: Record<string, string> = {
  bad: "That code isn't right. Please check and try again.",
  expired: "This code has expired. Please ask for a new one.",
  tries: "Too many wrong tries. Please ask for a new code.",
  none: "Please ask for a code first.",
};

export async function POST(req: NextRequest) {
  try {
    const auth = await requireLogin(req);
    if (auth instanceof Response) return auth;
    const { token, claims } = auth;
    if (claims.business_type === "admin" || !claims.business_id) return err("Only the EPC can verify its email.", 403);

    const b = (await req.json().catch(() => ({}))) as { action?: string; email?: string; code?: string };
    const email = String(b.email ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return err("Enter a valid email address.", 400);
    const db = dbAs(token);

    if (b.action === "send") {
      if (!mailConfigured()) return err("Email isn't configured yet. Please contact the Capital Craft team.", 500);
      const code = newEmailCode();
      const { data, error } = await db.rpc("epc_email_code_start", { p_email: email, p_code_hash: emailCodeHash(claims.business_id, email, code) });
      if (error) return err(error.message, 500);
      if (data !== "ok") { const [m, s] = SEND_SAYS[String(data)] ?? ["Couldn't send the code.", 400]; return err(m, s); }
      try {
        await sendEmailCode(email, code);
      } catch (e) {
        return err("Couldn't send the email — " + errText(e), 502);
      }
      return NextResponse.json({ ok: true });
    }

    if (b.action === "verify") {
      const code = String(b.code ?? "").replace(/\D/g, "");
      if (code.length !== 6) return err("Enter the 6-digit code.", 400);
      const { data, error } = await db.rpc("epc_email_code_check", { p_email: email, p_code_hash: emailCodeHash(claims.business_id, email, code) });
      if (error) return err(error.message, 500);
      if (data !== "ok") return err(CHECK_SAYS[String(data)] ?? "Couldn't verify the code.", 400);
      return NextResponse.json({ ok: true, email });
    }

    return err("Unknown action.", 400);
  } catch (e) {
    const msg = errText(e);
    console.error("[email-code] error:", msg);
    return err(msg, 500);
  }
}
