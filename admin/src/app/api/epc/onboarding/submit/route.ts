// POST /api/epc/onboarding/submit
//
// "Submit for verification" (Review) for an EPC onboarding itself (migration 0149):
// emails a one-time password to the verified contact email FIRST, then saves it
// (must be changed at first login; a copy is kept for the main admin — 0142) and
// moves the draft to under_review. The EPC then logs in again with its mobile and
// the one-time password, and sets its own password. A failed email changes nothing.

import { NextRequest, NextResponse } from "next/server";
import { err, dbAs, requireLogin } from "@/lib/api";
import { generateStrongPassword } from "@/lib/password-gen";
import { publicOrigin } from "@/lib/login-password-server";
import { sendOnboardingOtp } from "@/lib/onboarding-mail";
import { mailConfigured } from "@/lib/mailer";
import { errText } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SAYS: Record<string, [string, number]> = {
  not_draft: ["Your profile is already submitted.", 409],
  email_not_verified: ["Please verify your email in Step 1 first.", 400],
};

export async function POST(req: NextRequest) {
  try {
    const auth = await requireLogin(req);
    if (auth instanceof Response) return auth;
    const { token, claims } = auth;
    if (claims.business_type === "admin" || !claims.business_id) return err("Only the EPC can submit its own profile.", 403);
    if (!mailConfigured()) return err("Email isn't configured yet. Please contact the Capital Craft team.", 500);

    const db = dbAs(token);
    const { data: b, error } = await db.from("epc_business")
      .select("status, contact_name, trade_name, legal_name, contact_mobile, contact_email, contact_email_verified")
      .eq("id", claims.business_id).maybeSingle();
    if (error) return err(error.message, 500);
    if (!b) return err("Account not found.", 404);
    if (b.status !== "draft") return err(SAYS.not_draft[0], SAYS.not_draft[1]);
    const email = String(b.contact_email ?? "").trim().toLowerCase();
    if (!email || email !== b.contact_email_verified) return err(SAYS.email_not_verified[0], SAYS.email_not_verified[1]);

    const otp = generateStrongPassword(10);
    try {
      await sendOnboardingOtp({
        to: email,
        name: b.contact_name || b.trade_name || b.legal_name || "there",
        mobile: String(b.contact_mobile ?? ""),
        otp,
        loginUrl: `${publicOrigin(req)}/login`,
      });
    } catch (e) {
      return err("Couldn't send the one-time password email — " + errText(e), 502);
    }

    const { data: r, error: subErr } = await db.rpc("epc_submit_onboarding", { p_password: otp });
    if (subErr) return err(subErr.message, 500);
    if (r !== "ok") { const [m, s] = SAYS[String(r)] ?? ["Couldn't submit the profile.", 400]; return err(m, s); }
    return NextResponse.json({ ok: true, sentTo: email });
  } catch (e) {
    const msg = errText(e);
    console.error("[onboarding/submit] error:", msg);
    return err(msg, 500);
  }
}
