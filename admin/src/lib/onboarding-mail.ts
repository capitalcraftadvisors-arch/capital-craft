// Server-only. EPC onboarding emails (migration 0149), sent from the Capital
// Craft Gmail (lib/mailer):
//   - the 6-digit code that verifies the contact email (Step 1);
//   - the one-time password sent to the verified email on "Submit for
//     verification", with how to log in again and set their own password.
// The code is stored only as an HMAC made with the server secret, so the
// database never holds it in a form the browser could use.

import { createHmac, randomInt } from "crypto";
import { sendMail } from "./mailer";
import { esc } from "./html";

const SECRET = process.env.APP_JWT_SECRET || "";

/** A fresh 6-digit code. */
export const newEmailCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, "0");

/** The stored form of a code: tied to the EPC and the address it was sent to. */
export function emailCodeHash(businessId: string, email: string, code: string): string {
  if (!SECRET) throw new Error("APP_JWT_SECRET is not set on this server");
  return createHmac("sha256", SECRET).update(`email-code:${businessId}:${email.trim().toLowerCase()}:${code.trim()}`).digest("base64url");
}

const WRAP = (body: string) =>
  `<div style="font-family:Arial,sans-serif;font-size:14px;color:#14235c;line-height:1.6">${body}
    <p style="margin-top:18px">Regards,<br/>Capital Craft Advisors</p></div>`;
const BOX = (v: string) =>
  `<div style="display:inline-block;font-family:monospace;font-size:20px;font-weight:bold;letter-spacing:2px;background:#eef3fc;border:1px solid #c7d5f0;border-radius:8px;padding:8px 16px">${esc(v)}</div>`;

export async function sendEmailCode(to: string, code: string): Promise<void> {
  await sendMail({
    to,
    subject: "Your Capital Craft verification code",
    text: `Your verification code is ${code}. It is valid for 10 minutes. If you did not ask for this code, you can ignore this email.\n\nRegards,\nCapital Craft Advisors`,
    html: WRAP(`<p>Namaste,</p>
      <p>Your verification code is:</p>
      ${BOX(code)}
      <p>It is valid for 10 minutes. If you did not ask for this code, you can ignore this email.</p>`),
  });
}

export async function sendOnboardingOtp(o: { to: string; name: string; mobile: string; otp: string; loginUrl: string }): Promise<void> {
  await sendMail({
    to: o.to,
    subject: "Your Capital Craft partner portal: one-time password",
    text: [
      `Namaste ${o.name},`,
      "",
      "Thank you for submitting your business profile to Capital Craft. To open your partner portal, please log in again:",
      `1. Go to ${o.loginUrl} (or click "EPC Login" on capitalcraft.in).`,
      `2. Enter your mobile number: ${o.mobile}`,
      `3. Enter this one-time password (OTP) in the Password box: ${o.otp}`,
      "4. Set your own password. Your partner portal will then open.",
      "",
      "Please keep this one-time password private.",
      "",
      "Regards,",
      "Capital Craft Advisors",
    ].join("\n"),
    html: WRAP(`<p>Namaste ${esc(o.name)},</p>
      <p>Thank you for submitting your business profile to Capital Craft. To open your partner portal, please log in again:</p>
      <ol style="padding-left:18px;margin:8px 0">
        <li>Go to <a href="${esc(o.loginUrl)}">${esc(o.loginUrl)}</a> (or click <b>EPC Login</b> on capitalcraft.in).</li>
        <li>Enter your mobile number: <b>${esc(o.mobile)}</b></li>
        <li>Enter this one-time password (OTP) in the <b>Password</b> box:</li>
      </ol>
      ${BOX(o.otp)}
      <ol start="4" style="padding-left:18px;margin:8px 0"><li>Set your own password. Your partner portal will then open.</li></ol>
      <p>Please keep this one-time password private.</p>`),
  });
}
