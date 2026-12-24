// PAN signature + the e-bill name tick (pointers 23/12/2026, migration 0166): the
// columns, how the chats keep the values, and the words every screen shows. Pure:
// safe in the browser and on the server.
//
//   pan_signed / coapp_pan_signed  read with the PAN (lib/doc-extractors geminiExtractPan):
//                                  true / false, null = not read or the read could not tell.
//                                  The Partner Portal chat takes a signed PAN only; the
//                                  Capital Craft team sees the warning and may keep it.
//   ebill_name_confirmed           a loan chat's tick "This e-bill is in <name>'s name",
//                                  given when the bill name read did not match the bill
//                                  owner's ID; the loan's Checks show it to the team.
//   ebill_name_confirmed_by        who gave it: "epc" (stamped by /api/epc/loan-apply) or
//                                  "team" (by update-fields); cleared with the tick.

import { hasCoapp, type CoappCols } from "./loan-doc-checklist";

export const ID_CHECK_COLUMNS = ["pan_signed", "coapp_pan_signed", "ebill_name_confirmed"] as const;
/** Who gave the e-bill name tick (0166): "epc" | "team", set by the route that saves the tick. */
export const BILL_TICK_BY = "ebill_name_confirmed_by";

/** A read's `signed` as the chats keep it: true → "true", false → "false", else "". */
export function signedValue(v: unknown): "true" | "false" | "" {
  return v === true ? "true" : v === false ? "false" : "";
}

/** Partner Portal chat, on an unsigned PAN (the read is not used). */
export function unsignedPanText(name?: string | null): string {
  const n = String(name ?? "").trim();
  return n
    ? `${n}'s PAN card isn't signed. Upload the PAN card signed by ${n}.`
    : "This PAN card isn't signed. Upload the PAN card signed by the customer.";
}

/** Team chats + classic form: the value shown for an unsigned PAN (kept, never blocked). */
export const PAN_UNSIGNED_TEAM = "Not signed. Get a signed PAN card from the customer.";

/** Whose PAN on file is unsigned: pan_signed === false → "applicant"; with a
 *  co-applicant (lib/loan-doc-checklist hasCoapp) coapp_pan_signed === false → "coapp".
 *  null / true never count. */
export function unsignedPans(l: Record<string, unknown>): ("applicant" | "coapp")[] {
  const out: ("applicant" | "coapp")[] = [];
  if (l.pan_signed === false) out.push("applicant");
  if (l.coapp_pan_signed === false && hasCoapp(l as CoappCols)) out.push("coapp");
  return out;
}

/** Team loan profile header line. names = the unsigned people's names. */
export function unsignedPanLine(names: string[]): string {
  return `PAN card not signed: ${names.join(", ")}. Take a signed PAN card photo from the customer.`;
}

/** The e-bill tick's words (both chats). */
export const billHolderLabel = (name: string) => `This e-bill is in ${name}'s name`;
export const billNameNote = (ebillName: string) => `Name on the bill: ${ebillName}`;

/** Checks panel value for a ticked mismatch: who ticked (ebill_name_confirmed_by, "epc" / "team"). */
export const billConfirmedText = (by: unknown) => (by === "epc" ? "Confirmed by EPC" : "Confirmed by team");
