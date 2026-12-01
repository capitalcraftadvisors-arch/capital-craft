// EPC business display helpers — shared by the admin EPC pages, the ZIP export
// and the partner's own Organization profile (pure, no IO: safe on the server).

export const BUSINESS_TYPE_LABEL: Record<string, string> = {
  proprietorship: "Proprietorship",
  pvt_ltd:        "Private Limited",
  partnership:    "Partnership",
  llp:            "LLP",
};

type Opt = { value: string; label: string };

/** Business type (constitution) choices — onboarding Step 2 and the team's EPC page. */
export const BUSINESS_TYPE_OPTIONS: Opt[] = Object.entries(BUSINESS_TYPE_LABEL).map(([value, label]) => ({ value, label }));

/** Onboarding Step 2 questions (epc_business, migration 0148). */
export const SOLAR_EXPERIENCE_OPTIONS: Opt[] = [
  { value: "lt1", label: "Less than 1 year" },
  { value: "1_3", label: "1–3 years" },
  { value: "3_5", label: "3–5 years" },
  { value: "gt5", label: "More than 5 years" },
];
export const MONTHLY_INSTALLS_OPTIONS: Opt[] = [
  { value: "lt5",   label: "Less than 5" },
  { value: "5_15",  label: "5–15" },
  { value: "15_25", label: "15–25" },
  { value: "25_50", label: "25–50" },
  { value: "gt50",  label: "More than 50" },
];
export const SEGMENT_OPTIONS: Opt[] = [
  { value: "residential", label: "Residential" },
  { value: "commercial",  label: "Commercial" },
  { value: "industrial",  label: "Industrial" },
  { value: "mixed",       label: "Mixed" },
];

/** A stored option key as its label (the key itself when unknown, null when empty). */
export function optionLabel(options: Opt[], v: string | null | undefined): string | null {
  if (!v) return null;
  return options.find((o) => o.value === v)?.label ?? v;
}

/** "City, State" — whichever is filled; null when neither. */
export function cityState(city: string | null | undefined, state: string | null | undefined): string | null {
  return [city, state].map((x) => (x ?? "").trim()).filter(Boolean).join(", ") || null;
}

/** An EPC's onboarding status as the team sees it (onboarding_status, migration 0001). */
export const EPC_STATUS_LABEL: Record<string, string> = {
  draft:        "Draft",
  under_review: "Under review",
  approved:     "Approved by Manish",
  on_hold:      "On hold",
  rejected:     "Rejected",
};

/** The heading for an EPC's people — by constitution. */
export function peopleHeading(bt: string | null | undefined): string {
  switch (bt) {
    case "proprietorship": return "Proprietor details";
    case "pvt_ltd":        return "Director details";
    case "partnership":
    case "llp":            return "Partner details";
    default:               return "Stakeholder details";
  }
}

/** Account number with all but the last 4 digits hidden. */
export function maskAcct(a: string | null | undefined): string {
  if (!a) return "—";
  if (a.length <= 4) return "•".repeat(6) + a;
  return "•".repeat(Math.max(6, a.length - 4)) + a.slice(-4);
}
