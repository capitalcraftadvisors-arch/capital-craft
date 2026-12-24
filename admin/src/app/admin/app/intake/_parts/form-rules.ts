// Intake chat — small rules on the chat's form: co-applicant present, answers that reset others, the read-row builders.

import type { Fetched, Form } from "@/components/chat/types";
import { hasCoapp as loanHasCoapp } from "@/lib/loan-doc-checklist";
import { BRAND_FIELDS, OTHER_BRAND, cfClearCols, isSpouse } from "@/lib/creditfair-fields";
import { PAN_UNSIGNED_TEAM } from "@/lib/id-checks";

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
// Set while a brand's "Other" is picked and its name is still to be typed: it asks
// the typed turn. Never saved ("_" keys aren't), and the word "Other" never is either.
export const brandOtherFlag = (field: string) => `_${field}_other`;
// The Credit Fair answers' knock-on changes (lib/creditfair-fields): a spouse
// co-applicant makes both of them married, with any answer once the relation is
// known (also a relation that came filled, so its turn was skipped and neither
// marital turn is asked); an answer that makes a detail not apply (mobile on the
// Aadhaar, living at the site, no work) clears that detail; a brand picked as
// "Other" is left empty, to be typed next (as in the Partner Portal chat). The
// new turns' ids are their columns.
export function cfAnswerPatch(turnId: string | undefined, value: string, f: Form): Form {
  if (!turnId) return {};
  const patch: Form = {};
  if (BRAND_FIELDS.has(turnId)) {
    if (value === OTHER_BRAND) patch[turnId] = "";
    patch[brandOtherFlag(turnId)] = value === OTHER_BRAND ? "1" : "";
  }
  const relation = turnId === "coapp_relation" ? value : f.coapp_relation;
  // Not with the co-applicant Yes / No: a "No" clears the co-applicant (coappDecision).
  if (turnId !== "coapp_needed" && hasCoapp(f) && isSpouse(relation) && (f.marital_status !== "married" || f.coapp_marital_status !== "married")) {
    patch.marital_status = "married"; patch.coapp_marital_status = "married";
  }
  if (value) for (const k of cfClearCols({ [turnId]: value }, f)) patch[k] = "";
  return patch;
}

// Build one editable "read from the document" row from a form value.
export function frow(label: string, value: string | undefined, field: string): Fetched {
  const v = (value ?? "").trim();
  return { label, value: v, ok: !!v, field };
}
// A PAN's "Signed" row from the chat's pan_signed / coapp_pan_signed ("true" /
// "false" / "", lib/id-checks signedValue): an unsigned card is a red line to act
// on (the team keeps the card, pointers 23/12/2026); no row when the read couldn't tell.
export function signedRow(v?: string): Fetched[] {
  if (v === "false") return [{ label: "Signed", value: PAN_UNSIGNED_TEAM, ok: true, warn: true }];
  if (v === "true") return [{ label: "Signed", value: "Yes", ok: true }];
  return [];
}
