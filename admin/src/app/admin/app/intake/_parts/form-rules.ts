// Intake chat — small rules on the chat's form: co-applicant present, answers that reset others, a read-row builder.

import type { Fetched, Form } from "@/components/chat/types";
import { hasCoapp as loanHasCoapp } from "@/lib/loan-doc-checklist";

// The chat's co-applicant answer as the saved flag (bill_on_applicant_name):
// false = a co-applicant (the RM said Yes, or the info sheet named one), true =
// "No co-applicant", null = not answered yet.
export const coappFlag = (f: Form): boolean | null =>
  (f._has_coapp === "1" || f.coapp_needed === "yes" ? false : f.coapp_needed === "no" ? true : null);
// A co-applicant is on this application — the profile's own rule (lib hasCoapp)
// on the chat's answer and the co-applicant documents read so far (15/12/2026:
// the chat had its own rule). It reveals the co-applicant document slots in the
// table and its detail turns.
export const hasCoapp = (f: Form) => loanHasCoapp({
  bill_on_applicant_name: coappFlag(f),
  coapp_pan_path: f.coapp_pan_path || null,
  coapp_aadhaar_front_path: f.coapp_aadhaar_front_path || null,
  coapp_aadhaar_back_path: f.coapp_aadhaar_back_path || null,
});
// The co-applicant Yes / No answer is the decision. A "No" also drops every
// co-applicant detail read or typed earlier, so the save clears them on the
// profile too (15/12/2026 — they stayed on the loan after a "No").
export function coappDecision(turnId: string | undefined, value: string, f: Form): Form {
  if (turnId !== "coapp_needed" || !value) return {};
  if (value === "yes") return { _has_coapp: "1" };
  const cleared: Form = { _has_coapp: "" };
  for (const k of Object.keys(f)) if (k.startsWith("coapp_") && k !== "coapp_needed" && f[k]) cleared[k] = "";
  return cleared;
}
// Changing the employment type clears a profession picked from the other list.
export const employmentReset = (turnId: string | undefined, value: string, f: Form): Form =>
  (turnId === "employment_type" && value !== (f.employment_type || "") ? { profession: "", profession_other: "" } : {});

// Build one editable "read from the document" row from a form value.
export function frow(label: string, value: string | undefined, field: string): Fetched {
  const v = (value ?? "").trim();
  return { label, value: v, ok: !!v, field };
}
