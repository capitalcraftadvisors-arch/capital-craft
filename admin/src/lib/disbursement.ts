// Shared disbursement logic — used by BOTH portals (admin loan table +
// disbursement screen, and the EPC dashboard table + disbursement screen) so
// the countdown can never disagree between the two.
//
// The 45-day clock starts on first_disbursement_date. Before the first
// disbursement is entered there's no clock yet, so we show the full window
// ("45 days") as a static default.
//
// Overdue is a FLAG, not a gate: it turns the countdown red for admin review
// and never blocks anything on its own.

export const DISBURSEMENT_WINDOW_DAYS = 45;

// Amber once the remaining window drops under this.
const AMBER_AT_DAYS = 10;

export type DeadlineTone = "green" | "amber" | "red";

export type DeadlineState = {
  /** true once first_disbursement_date is set — i.e. the clock is running. */
  started: boolean;
  /** true once the 2nd tranche is paid — the window is closed, nothing is due. */
  done: boolean;
  /** Days left. Negative = overdue. Defaults to the full window before start. */
  daysRemaining: number;
  overdue: boolean;
  tone: DeadlineTone;
  /** Short label for tables: "45 days" / "12 days left" / "3 days overdue". */
  label: string;
  /** first_disbursement_date + 45 days (mirrors the generated DB column). */
  deadline: Date | null;
};

// Parses a DATE column ("YYYY-MM-DD") as a LOCAL calendar date. Using
// new Date("YYYY-MM-DD") would parse as UTC midnight and can land on the
// previous day in IST, which would skew the countdown by one.
function parseDateOnly(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) {
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : startOfDay(d);
  }
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function deadlineState(firstDisbursementDate?: string | null, secondDisbursed = false): DeadlineState {
  // Clock not started — show the full window as the default.
  if (!firstDisbursementDate) {
    return {
      started: false, done: false,
      daysRemaining: DISBURSEMENT_WINDOW_DAYS,
      overdue: false,
      tone: "green",
      label: `${DISBURSEMENT_WINDOW_DAYS} days`,
      deadline: null,
    };
  }

  const start = parseDateOnly(firstDisbursementDate);
  if (!start) {
    return {
      started: false, done: false,
      daysRemaining: DISBURSEMENT_WINDOW_DAYS,
      overdue: false,
      tone: "green",
      label: `${DISBURSEMENT_WINDOW_DAYS} days`,
      deadline: null,
    };
  }

  const deadline = new Date(start.getFullYear(), start.getMonth(), start.getDate() + DISBURSEMENT_WINDOW_DAYS);
  // Fully disbursed — the 2nd tranche is in, so there is no countdown left.
  if (secondDisbursed) {
    return { started: true, done: true, daysRemaining: DISBURSEMENT_WINDOW_DAYS, overdue: false, tone: "green", label: "Done", deadline };
  }
  const today = startOfDay(new Date());
  const daysRemaining = Math.round((deadline.getTime() - today.getTime()) / DAY_MS);
  const overdue = daysRemaining < 0;

  const tone: DeadlineTone = overdue ? "red" : daysRemaining < AMBER_AT_DAYS ? "amber" : "green";
  const label = overdue
    ? `${Math.abs(daysRemaining)} ${Math.abs(daysRemaining) === 1 ? "day" : "days"} overdue`
    : `${daysRemaining} ${daysRemaining === 1 ? "day" : "days"} left`;

  return { started: true, done: false, daysRemaining, overdue, tone, label, deadline };
}

// Tailwind classes for the countdown pill, keyed by tone. Brand green /
// existing amber / red — same palette the rest of the admin uses.
export const DEADLINE_PILL: Record<DeadlineTone, string> = {
  green: "bg-cc-tint text-cc-green border border-cc-line",
  amber: "bg-warn-tint text-warn-ink border border-warn-line",
  red:   "bg-red-50 text-red-700 border border-red-200",
};

// The lender's deductions entered with the 1st disbursement (migration 0111).
// The 2nd disbursement must equal sanctioned − (1st + these).
export const FIRST_CHARGES = [
  { key: "first_processing_fee", label: "Processing Fees Charged (including GST)" },
  { key: "first_legal_charges",  label: "Legal document charges" },
  { key: "first_cersai_charges", label: "CERSAI Hypothecation charges" },
] as const;
export type FirstChargeKey = typeof FIRST_CHARGES[number]["key"];
/** The SELECT list for the three charge columns. */
export const FIRST_CHARGE_COLS = FIRST_CHARGES.map((c) => c.key).join(", ");

/** Sum of the 1st-disbursement charges (missing = 0, e.g. entries from before 0111). */
export function firstCharges(l: Partial<Record<FirstChargeKey, number | string | null>>): number {
  return FIRST_CHARGES.reduce((s, c) => s + (Number.isFinite(Number(l[c.key])) ? Number(l[c.key]) : 0), 0);
}

/** The 1st disbursement as the Loans table and the profile show it: Credit Fair
 *  pays out net of its charges, so its amount + the three charges; every other
 *  lender (Solfin …) the amount as entered. Null before the 1st disbursement. */
export function firstDisbursedShown(l: Partial<Record<FirstChargeKey, number | string | null>> & {
  first_disbursement_amount?: number | string | null; approved_lender?: string | null;
}): number | null {
  if (l.first_disbursement_amount == null) return null;
  const a = Number(l.first_disbursement_amount) || 0;
  return l.approved_lender === "creditfair" ? a + firstCharges(l) : a;
}

/** Sanctioned − (first disbursement + its charges). Null when we don't know the sanctioned amount. */
export function remainingAmount(
  sanctioned: number | null | undefined,
  first: number | null | undefined,
  charges = 0,
): number | null {
  const s = Number(sanctioned);
  if (!Number.isFinite(s)) return null;
  const f = Number.isFinite(Number(first)) ? Number(first) : 0;
  return Math.max(0, s - f - charges);
}

/** The amount shown in the Amount column: sanctioned once approved, else applied. */
export function displayAmount(loan: {
  status?: string | null;
  sanctioned_amount?: number | null;
  loan_amount_required?: number | null;
  loan_amount?: number | null;
}): number | null {
  if (loan.status === "approved" && loan.sanctioned_amount != null) {
    return Number(loan.sanctioned_amount);
  }
  const n = loan.loan_amount_required ?? loan.loan_amount;
  return n == null ? null : Number(n);
}

// ── The 2nd-tranche (completion) documents ──────────────────────────────────
// ONE list for the upload slots, the lender email, the lock (0138) and the rows
// the team can reopen with Message to EPC. The 6 are required (the n/6 count);
// the "Additional documents" (0137) are optional and never counted.
// The DCR certificate (Domestic Content Requirement of the solar modules) is taken
// from 18/12/2026 (the user; 0163).
export const COMPLETION_DOCS = [
  { category: "completion_invoice",        label: "Final invoice" },
  { category: "completion_panel_photo",    label: "Customer with panel" },
  { category: "completion_inverter_photo", label: "Customer with inverter" },
  { category: "completion_meter_photo",    label: "Customer with meter" },
  { category: "completion_report",         label: "Completion report" },
  { category: "completion_dcr",            label: "DCR certificate" },
] as const;
export type CompletionCategory = typeof COMPLETION_DOCS[number]["category"];
export const COMPLETION_CATEGORIES: readonly CompletionCategory[] = COMPLETION_DOCS.map((d) => d.category);
export const COMPLETION_OTHER = { category: "completion_other", label: "Additional documents" } as const;
/** Every 2nd-tranche document the EPC sends — what locks, and what can be reopened. */
export const TRANCHE2_KEYS: readonly string[] = [...COMPLETION_CATEGORIES, COMPLETION_OTHER.category];

/** A 2nd-tranche document's name ("Final invoice"), or null for any other key. */
export function completionLabel(key: string): string | null {
  if (key === COMPLETION_OTHER.category) return COMPLETION_OTHER.label;
  return COMPLETION_DOCS.find((d) => d.category === key)?.label ?? null;
}

/** The EPC's 2nd-tranche documents are sent and locked (0138); `reopened` = what
 *  the team opened again with Message to EPC. */
export function tranche2Lock(l: { tranche2_submitted_at?: string | null; tranche2_allow?: string[] | null }): { locked: boolean; reopened: string[] } {
  return { locked: !!l.tranche2_submitted_at, reopened: Array.isArray(l.tranche2_allow) ? l.tranche2_allow : [] };
}
