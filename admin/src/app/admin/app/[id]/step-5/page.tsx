"use client";

// Loan Application — Step 5 (Loan Offers)
//
// Sections:
//   a. Header + tracker (Step 5 of 6, 67% complete)
//   b. Your Loan Profile — read-only recap of loan amount / monthly
//      bill / annual income captured earlier
//   c. Info box (Capital Craft language — no "Solfin", no "pre-approved")
//   d. RM inputs: subsidy case, central subsidy (auto-suggested, editable),
//      state subsidy. The ROI is a fixed backend rate and is never shown.
//   e. Five tenure cards (1..5 years) with live-computed Monthly EMI + Subsidy EMI
//   f. Prev / Save & Continue
//
// EMI math is REDUCING BALANCE, computed client-side and reactive to the
// subsidy inputs. The subsidy EMI applies to (loan - central - state),
// floored at zero.
//
// The page frame, section cards, Previous/Save bar and the save call come
// from the shared loan-form kit (components/loan-form).

import { useEffect, useId, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import { supabase } from "@/lib/supabase";
import {
  StepHeader, StepLoading, StepNotFound, StepTracker, StepTitle, StepNav,
  FormSection, H18, FIELD_LABEL, RadioDot, EPC_JOIN, saveStep, stepPath, type EpcNames,
} from "@/components/loan-form";
import { amountInput, fmtRupees } from "@/lib/money";
// EMI + subsidy math shared with the EPC apply flow — see lib/emi.ts.
import {
  TENURES, DEFAULT_INDICATIVE_ROI,
  computeCentralSubsidy, computeEmi,
} from "@/lib/emi";

type Loan = {
  id: string;
  current_step: number;
  created_at: string;
  loan_amount_required:  number | null;
  monthly_bill_amount:   number | null;
  annual_income:         number | null;
  project_size:          number | null;
  project_size_unit:     "kw" | "mw" | null;
  plant_use_type:        "residential" | "commercial" | null;
  // Prior Step 5 selections (to prefill on re-visit)
  roi_percent:            number | null;
  central_subsidy:        number | null;
  state_subsidy:          number | null;
  selected_tenure_years:  number | null;
  epc_business: EpcNames | null;
};

export default function LoanAppStep5Page() {
  return (
    <AuthGuard allow={["admin"]}>
      <Inner />
    </AuthGuard>
  );
}

function Inner() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  const [loan, setLoan] = useState<Loan | null>(null);
  const [loading, setLoading] = useState(true);

  // Inputs
  const [stateSubsidy, setStateSub]   = useState<string>("");
  const [subsidyCase, setSubsidyCase] = useState<"subsidy" | "non_subsidy">("subsidy");
  const [centralSub, setCentralSub]   = useState<string>(""); // editable central subsidy
  const [selectedTenure, setTenure]   = useState<number | null>(null);
  const subsidyCaseId = useId(); // ties the "Subsidy case?" label to its dropdown

  // Save
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const { data } = await supabase()
        .from("epc_applications")
        .select(
          "id, current_step, created_at, " +
          "loan_amount_required, monthly_bill_amount, annual_income, " +
          "project_size, project_size_unit, plant_use_type, " +
          "roi_percent, central_subsidy, state_subsidy, selected_tenure_years, " +
          EPC_JOIN,
        )
        .eq("id", params.id)
        .maybeSingle();
      const l = data as unknown as Loan | null;
      setLoan(l);
      if (l) {
        if (l.state_subsidy != null) setStateSub(String(l.state_subsidy));
        if (l.selected_tenure_years != null) setTenure(l.selected_tenure_years);
        // Subsidy case + central subsidy: use the stored value if any, else
        // auto-suggest from PM Surya Ghar tiers. Non-subsidy ⇒ 0.
        const kw = l.project_size ? (l.project_size_unit === "mw" ? l.project_size * 1000 : l.project_size) : null;
        const auto = l.plant_use_type === "commercial" ? 0 : computeCentralSubsidy(kw);
        if (l.central_subsidy != null) {
          setCentralSub(String(l.central_subsidy));
          setSubsidyCase(l.central_subsidy > 0 ? "subsidy" : "non_subsidy");
        } else {
          setCentralSub(String(auto));
          setSubsidyCase(l.plant_use_type === "commercial" ? "non_subsidy" : "subsidy");
        }
      }
      setLoading(false);
    })();
  }, [params.id]);

  // No forward-redirect — the flow stays editable from the Step-6 review.

  // Convert project_size to kW for subsidy math.
  const sizeKw = useMemo(() => {
    if (!loan?.project_size) return null;
    return loan.project_size_unit === "mw"
      ? loan.project_size * 1000
      : loan.project_size;
  }, [loan]);

  // Subsidy is admin-selectable now (Subsidy / Non-subsidy) and the central
  // subsidy amount is editable — auto-suggested from PM Surya Ghar tiers.
  const isCommercial = loan?.plant_use_type === "commercial";
  const CENTRAL_SUBSIDY_CAP = 78000;
  const centralSubsidy = subsidyCase === "non_subsidy" ? 0 : Math.max(0, Math.min(CENTRAL_SUBSIDY_CAP, Number(centralSub) || 0));

  // EMI is computed at a fixed backend rate (never shown). "Valid" now just
  // means there's a loan amount to compute against.
  const roiNum         = DEFAULT_INDICATIVE_ROI;
  const roiValid       = (loan?.loan_amount_required ?? 0) > 0;
  const stateSubsidyN  = subsidyCase === "non_subsidy" ? 0 : Math.max(0, Number(stateSubsidy) || 0);
  const totalSubsidy   = centralSubsidy + stateSubsidyN;

  const loanAmount     = loan?.loan_amount_required ?? 0;
  const subsidyPrincipal = Math.max(0, loanAmount - totalSubsidy);

  // Per-tenure EMIs
  const emiRows = useMemo(() => {
    if (!roiValid) return TENURES.map((t) => ({ years: t, monthly: null as number | null, subsidy: null as number | null }));
    return TENURES.map((t) => ({
      years: t,
      monthly: computeEmi(loanAmount, roiNum, t),
      subsidy: computeEmi(subsidyPrincipal, roiNum, t),
    }));
  }, [roiValid, loanAmount, roiNum, subsidyPrincipal]);

  // Saves the step, then opens step `to` (a tracker step) or the review.
  async function saveAndGo(to?: number) {
    if (!loan || saving) return; // admin-only flow: never block on missing fields
    setSaveError(null);
    setSaving(true);
    try {
      // Admin-only flow: a tenure may not be picked — save null-safe as a draft.
      const chosen = emiRows.find((r) => r.years === selectedTenure);
      const error = await saveStep(loan.id, 5, {
        roi_percent:           roiNum,
        central_subsidy:       centralSubsidy,
        state_subsidy:         stateSubsidyN,
        selected_tenure_years: chosen?.years ?? null,
        selected_monthly_emi:  chosen?.monthly ?? null,
        selected_subsidy_emi:  chosen?.subsidy ?? null,
      });
      if (error) { setSaveError(error); setSaving(false); return; }
      router.push(stepPath(loan.id, to ?? 6));
    } catch (e) {
      setSaveError((e as Error)?.message || "Network error.");
      setSaving(false);
    }
  }

  if (loading) return <StepLoading />;
  if (!loan) return <StepNotFound />;

  return (
    <main className="min-h-screen bg-bg-soft">
      <StepHeader step={5} backTo={`/admin/app/${params.id}/step-4`} />

      <section className="max-w-[900px] mx-auto px-5 sm:px-7 py-8 space-y-6">
        <StepTracker loan={loan} step={5} onStep={(t) => void saveAndGo(t)} />

        <StepTitle title="Loan Offers">
          Set the subsidy inputs, then pick a tenure. Monthly EMI and
          Subsidy EMI recompute live as you adjust the fields.
        </StepTitle>

        {/* b. Your Loan Profile */}
        <FormSection title="Your loan profile" titleClassName={H18}>
          <div className="grid sm:grid-cols-3 gap-4">
            <ProfileTile label="Loan amount required" value={fmtRupees(loan.loan_amount_required)} accent="green" />
            <ProfileTile label="Monthly bill" value={fmtRupees(loan.monthly_bill_amount)}   accent="sky" />
            <ProfileTile label="Annual income" value={fmtRupees(loan.annual_income)}         accent="green" />
          </div>
        </FormSection>

        {/* c. Info box — Capital Craft wording */}
        <div className="rounded-input border border-cc-blue-line bg-cc-blue-tint p-5 flex gap-3">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#185fa5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 mt-0.5">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
          <p className="text-[13px] text-cc-ink leading-relaxed">
            Based on the details declared, here are indicative loan options for your
            solar project from <span className="font-semibold">Capital Craft Financial Advisors</span>.
            Final terms are subject to document verification and lender approval.
          </p>
        </div>

        {/* Amber disclaimer strip — regulatory-friendly wording */}
        <div className="rounded-input border-l-4 border-l-amber-400 border border-amber-200 bg-amber-50 p-4 flex gap-3">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#854f0b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 mt-0.5">
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <p className="text-[12px] text-warn-ink leading-relaxed">
            <span className="font-semibold">Disclaimer:</span> The interest rate (ROI) and EMI figures
            displayed above are <span className="font-semibold">indicative</span> and are provided solely
            for reference. All rates and repayment amounts are subject to the sole discretion of the
            lending bank / NBFC and will be finalized only after complete document verification and
            formal approval by the lender. Capital Craft Financial Advisors makes no guarantee that the
            indicative terms shown will be offered by the eventual lender.
          </p>
        </div>

        {/* d. RM inputs */}
        <FormSection title="Loan configuration" titleClassName={H18}>
          {/* ROI input removed — EMI is computed at a fixed backend rate that is
              never surfaced. Only subsidy inputs remain here. */}
          <div className="grid sm:grid-cols-2 gap-4">
            {/* Subsidy vs non-subsidy — admin's explicit choice. */}
            <div>
              <label htmlFor={subsidyCaseId} className={FIELD_LABEL}>Subsidy case?</label>
              <Select
                id={subsidyCaseId}
                value={subsidyCase}
                onChange={(e) => {
                  const v = e.target.value as "subsidy" | "non_subsidy";
                  setSubsidyCase(v);
                  if (v === "non_subsidy") setCentralSub("0");
                  else if (!(Number(centralSub) > 0)) setCentralSub(String(isCommercial ? 0 : computeCentralSubsidy(sizeKw)));
                }}
                options={[{ value: "subsidy", label: "Subsidy case" }, { value: "non_subsidy", label: "Non-subsidy case" }]}
              />
              <p className="mt-1.5 text-[11px] text-text-muted">Whether PM Surya Ghar / state subsidy applies to this case.</p>
            </div>

            <Input
              label="Central Subsidy (₹)"
              type="text"
              inputMode="numeric"
              value={subsidyCase === "non_subsidy" ? "0" : centralSub}
              disabled={subsidyCase === "non_subsidy"}
              onChange={(e) => setCentralSub(amountInput(e.target.value))}
              placeholder="0"
              hint={subsidyCase === "non_subsidy"
                ? "Non-subsidy case — no central subsidy."
                : `Editable · auto-suggested from PM Surya Ghar tiers (${sizeKw ? `${sizeKw} kW` : "—"}). Max ₹78,000.`}
            />

            <Input
              label="State Subsidy (₹)"
              type="text"
              inputMode="numeric"
              value={subsidyCase === "non_subsidy" ? "0" : stateSubsidy}
              disabled={subsidyCase === "non_subsidy"}
              onChange={(e) => setStateSub(amountInput(e.target.value))}
              placeholder="0"
              hint="Enter applicable state subsidy if any; conditional per state/eligibility."
            />
          </div>
        </FormSection>

        {/* e. Tenure cards */}
        <FormSection
          title="Select loan tenure"
          subtitle={roiValid
            ? "Pick the tenure the customer prefers. EMIs recompute automatically."
            : "Enter the loan amount in Step 3 to see EMI options."}
          titleClassName={H18}
        >
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {emiRows.map((row) => {
              const active = selectedTenure === row.years;
              return (
                <button
                  key={row.years}
                  type="button"
                  onClick={() => roiValid && setTenure(row.years)}
                  disabled={!roiValid}
                  className={[
                    "text-left rounded-input border-2 p-4 transition-colors relative",
                    "focus:outline-none focus-visible:ring-2 focus-visible:ring-cc-blue",
                    !roiValid
                      ? "border-line bg-white opacity-60 cursor-not-allowed"
                      : active
                      ? "border-cc-green bg-cc-wash"
                      : "border-line bg-white hover:border-cc-blue",
                  ].join(" ")}
                >
                  <RadioDot active={active} />

                  <p className="font-display font-bold text-[18px] text-cc-ink">
                    {row.years} {row.years === 1 ? "Year" : "Years"}
                  </p>

                  <div className="mt-3 space-y-1.5">
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-text-muted font-semibold">
                        Monthly EMI
                      </p>
                      <p className="font-display font-bold text-[16px] text-cc-blue">
                        {row.monthly !== null ? fmtRupees(row.monthly) : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-text-muted font-semibold">
                        Subsidy EMI
                      </p>
                      <p className="text-[13px] font-semibold text-cc-ink">
                        {row.subsidy !== null ? fmtRupees(row.subsidy) : "—"}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {!roiValid && (
            <p className="text-[12px] text-text-muted italic">
              Enter the loan amount to see EMIs.
            </p>
          )}
        </FormSection>

        {/* f. Prev / Save */}
        <StepNav
          error={saveError}
          roomyError
          prevTo={`/admin/app/${loan.id}/step-4`}
          onNext={() => void saveAndGo()}
          saving={saving}
          nextLabel="Save & Continue"
        />
      </section>
    </main>
  );
}

// ── Small helpers ────────────────────────────────────────────────────

function ProfileTile({
  label, value, accent,
}: {
  label: string;
  value: string;
  accent: "green" | "sky";
}) {
  const border = accent === "green" ? "border-cc-line" : "border-cc-blue-line";
  const bg     = accent === "green" ? "bg-cc-wash"    : "bg-cc-blue-tint";
  const text   = accent === "green" ? "text-cc-ink"  : "text-[#0f2447]";
  return (
    <div className={"rounded-input border-2 p-4 " + border + " " + bg}>
      <p className="text-[11px] uppercase tracking-wide text-text-muted font-semibold">{label}</p>
      <p className={"mt-1.5 font-display font-bold text-[20px] " + text}>{value}</p>
    </div>
  );
}
