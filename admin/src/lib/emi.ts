// Shared EMI + subsidy math for the loan-application flows.
//
// Single source of truth used by BOTH the admin Step 5 (Loan Offers)
// page and the EPC-facing 3-page apply flow — same reducing-balance
// formula, same PM Surya Ghar subsidy tiers, so the numbers a customer
// sees in either flow always agree.

export const CENTRAL_SUBSIDY_CAP = 78000;
export const TENURES = [1, 2, 3, 4, 5] as const;

// Fixed reducing-balance rate used to compute every loan EMI. This is a
// BACKEND-ONLY value — the rate itself is never shown to admins or EPCs; only
// the resulting EMI amounts are displayed.
export const DEFAULT_INDICATIVE_ROI = 16;

// The project_size_unit values a loan stores (DB CHECK kw|mw).
export const PROJECT_SIZE_UNITS: ReadonlySet<string> = new Set(["kw", "mw"]);

// System size in kW from project_size + project_size_unit (MW × 1000); null
// when no size is known. The one converter for subsidy, lender sheets and the
// chats (15/12/2026 — an MW size read as kW was 1000× too small).
export function kWOf(size: unknown, unit: string | null | undefined): number | null {
  const s = Number(size);
  if (!Number.isFinite(s) || s <= 0) return null;
  return String(unit ?? "").toLowerCase() === "mw" ? Math.round(s * 1000 * 1000) / 1000 : s;
}

// PM Surya Ghar central subsidy tiers on installed capacity (kW):
//   1 kW  → ₹30,000
//   2 kW  → ₹60,000
//   ≥3 kW → ₹78,000 (cap)
export function computeCentralSubsidy(kw: number | null): number {
  if (kw == null || !Number.isFinite(kw) || kw <= 0) return 0;
  const whole = Math.floor(kw);
  if (whole <= 0) return 0;
  if (whole === 1) return 30000;
  if (whole === 2) return 60000;
  return CENTRAL_SUBSIDY_CAP;
}

// PM Surya Ghar is for homes only — no central subsidy on commercial plants.
export function centralSubsidyFor(kw: number | null, commercial: boolean): number {
  return commercial ? 0 : computeCentralSubsidy(kw);
}

// State subsidy in the quotation builder: a fixed ₹17,000 for now, whatever the size.
export const STATE_SUBSIDY = 17000;
export function stateSubsidyFor(kw: number): number {
  return kw > 0 ? STATE_SUBSIDY : 0;
}

// Reducing-balance EMI, rounded to the nearest rupee.
// principal in rupees, roi in percent per annum, years whole years.
export function computeEmi(principal: number, roiPct: number, years: number): number {
  if (principal <= 0 || roiPct <= 0 || years <= 0) return 0;
  const r = (roiPct / 100) / 12;
  const n = years * 12;
  const pow = Math.pow(1 + r, n);
  return Math.round(principal * r * pow / (pow - 1));
}

// Flat-rate EMI (interest on the full principal for the whole tenure), rounded
// to the nearest rupee — how some EPCs quote financing.
export function computeFlatEmi(principal: number, flatPct: number, years: number): number {
  if (principal <= 0 || years <= 0) return 0;
  return Math.round((principal * (1 + (flatPct / 100) * years)) / (12 * years));
}
