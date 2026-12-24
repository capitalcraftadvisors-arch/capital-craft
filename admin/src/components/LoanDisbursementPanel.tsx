"use client";

// Loan disbursement panel — ONE implementation for the disbursement page and
// the loan profile's "1st Disbursement" / "2nd Disbursement" stages.
//   part "first"  → 1st-tranche documents + the 1st disbursement (starts the
//                   45-day clock)
//   part "second" → completion documents, their admin review, the 2nd amount
//   part "all"    → both (the disbursement page)
//
// Only admins can write the amounts — migration 0044's
// trg_disbursement_admin_only enforces that at the DB level (0111 for the
// 1st-disbursement charges).
//
// The 1st disbursement is entered with the lender's three charges (processing
// fee incl. GST, legal, CERSAI); the 2nd must then equal
// sanctioned − (1st + charges), or it isn't saved.
//
// Pendings (lib/review; migrations 0092 + 0121): a team member's saved 1st / 2nd
// disbursement is locked and waits for the main admin's check (ReviewBar —
// approve, send back, edit, undo). Each stage opens for the team only once the
// one before it is approved: approval details → 1st disbursement → completion
// documents + 2nd disbursement.
//
// `suggestFirst` (the loan profile's Credit Fair box, "Fill 1st disbursement"): the
// amount and date Credit Fair disbursed, filled into an unsaved 1st disbursement;
// the team enters the charges and saves as always.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { getBusiness, isMainAdmin } from "@/lib/auth";
import { reviewPatch, reviewError, reviewOpen, reviewState, canEditReview, invalidatePendingCount, type ReviewItem } from "@/lib/review";
import { logLoanActivity } from "@/lib/loanAudit";
import { invalidateLoanBoards } from "@/lib/ops-board";
import CompletionDocsSection from "@/components/CompletionDocsSection";
import EmailComposerModal from "@/components/EmailComposerModal";
import ReviewBar from "@/components/ReviewBar";
import { lenderName } from "@/lib/lenders";
import DateField from "@/components/ui/DateField";
import { I, KV, Section, StatusBtn } from "@/components/view/ViewKit";
import { amountInput, fmtRupeesExact } from "@/lib/money";
import { fmtDate, localIsoDate } from "@/lib/dates";
import { askConfirm } from "@/lib/confirm";
import {
  remainingAmount, DISBURSEMENT_WINDOW_DAYS,
  FIRST_CHARGES, firstCharges, type FirstChargeKey,
  COMPLETION_CATEGORIES, completionLabel, tranche2Lock,
} from "@/lib/disbursement";

type Loan = Record<string, any>;

// The team's lock until the admin approves the stage before.
function LockNote({ what }: { what: string }) {
  return (
    <div className="mt-5 flex items-center gap-2.5 rounded-[8px] border border-warn-line bg-warn-wash px-4 py-3 text-[13px] font-medium text-warn-ink">
      <span className="shrink-0 inline-flex">{I.lock}</span>
      Locked — waiting for the admin to approve the {what}.
    </div>
  );
}

export default function LoanDisbursementPanel({
  loan, part, onChanged, suggestFirst,
}: {
  loan: Loan;
  part: "first" | "second" | "all";
  /** Re-read the loan row after a save. */
  onChanged: () => Promise<void> | void;
  /** Credit Fair's 1st disbursement (amount, YYYY-MM-DD) for an unsaved one. */
  suggestFirst?: { amount: number; date: string } | null;
}) {
  const [firstAmt, setFirstAmt]   = useState("");
  const [firstDate, setFirstDate] = useState(localIsoDate(new Date()));
  const [charges, setCharges] = useState<Record<FirstChargeKey, string>>({ first_processing_fee: "", first_legal_charges: "", first_cersai_charges: "" });
  const [secondAmt, setSecondAmt]   = useState("");
  const [secondDate, setSecondDate] = useState(localIsoDate(new Date()));
  const [busy, setBusy] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [docsUploaded, setDocsUploaded] = useState(0);
  // The completion set (COMPLETION_DOCS); the docs section reports the live total
  // via onCountChange, this is just the pre-load default.
  const [docsTotal, setDocsTotal] = useState(COMPLETION_CATEGORIES.length);
  // Tranche-1 docs (Feasibility + MMR / Advance receipt) gate the 1st disbursement.
  const [t1Uploaded, setT1Uploaded] = useState(0);
  const [t1Total, setT1Total] = useState(0);
  // The main admin re-opened a checked tranche to correct it.
  const [editing, setEditing] = useState<ReviewItem | null>(null);

  // Show what's saved (the form opens filled in).
  useEffect(() => {
    if (loan.first_disbursement_amount != null) setFirstAmt(String(loan.first_disbursement_amount));
    if (loan.first_disbursement_date) setFirstDate(String(loan.first_disbursement_date).slice(0, 10));
    if (loan.second_disbursement_amount != null) setSecondAmt(String(loan.second_disbursement_amount));
    if (loan.second_disbursement_date) setSecondDate(String(loan.second_disbursement_date).slice(0, 10));
    // A 1st disbursement saved before the charges existed opens them at 0.
    setCharges((c) => {
      const next = { ...c };
      for (const { key } of FIRST_CHARGES) {
        if (loan[key] != null) next[key] = String(loan[key]);
        else if (loan.first_disbursement_amount != null) next[key] = "0";
      }
      return next;
    });
  }, [loan.first_disbursement_amount, loan.first_disbursement_date, loan.second_disbursement_amount, loan.second_disbursement_date,
      loan.first_processing_fee, loan.first_legal_charges, loan.first_cersai_charges]);

  // Credit Fair's 1st disbursement, once per suggestion, while none is saved.
  const firstUnsaved = loan.first_disbursement_amount == null;
  useEffect(() => {
    if (!suggestFirst || !firstUnsaved) return;
    setFirstAmt(amountInput(String(suggestFirst.amount)));
    if (/^\d{4}-\d{2}-\d{2}$/.test(suggestFirst.date)) setFirstDate(suggestFirst.date);
  }, [suggestFirst, firstUnsaved]);

  async function saveFirst() {
    if (busy) return;
    if (!["approved", "rfd", "sent_to_nbfc", "disbursed"].includes(String(loan.status))) {
      setError("This application is not approved yet. A lender must approve it before any disbursement.");
      return;
    }
    const amt = Number(firstAmt);
    if (!Number.isFinite(amt) || amt <= 0) { setError("Enter a valid first disbursement amount."); return; }
    // All three charges are required (0 is allowed).
    const chargeVals = {} as Record<FirstChargeKey, number>;
    for (const c of FIRST_CHARGES) {
      const v = charges[c.key].trim();
      if (v === "" || !Number.isFinite(Number(v))) { setError(`Enter the ${c.label}.`); return; }
      chargeVals[c.key] = Number(v);
    }
    const total = amt + firstCharges(chargeVals);
    const sanctioned = Number(loan.sanctioned_amount ?? 0);
    if (sanctioned > 0 && total > sanctioned) {
      const ok = await askConfirm(
        `The first disbursement plus charges (${fmtRupeesExact(total)}) is MORE than the sanctioned amount (${fmtRupeesExact(sanctioned)}).\n\nAre you sure?`,
      );
      if (!ok) return;
    }
    setBusy(true); setError(null); setMsg(null);
    const { error: e } = await supabase()
      .from("epc_applications")
      .update({ first_disbursement_amount: amt, ...chargeVals, first_disbursement_date: firstDate, ...reviewPatch("disb1") })
      .eq("id", loan.id);
    if (e) { setError("Couldn't save — " + reviewError(e.message)); setBusy(false); return; }
    await logLoanActivity(loan.id, "status_change", {
      detail: `First disbursement ${fmtRupeesExact(amt)} + charges ${fmtRupeesExact(total - amt)} on ${fmtDate(firstDate)} — 45-day clock started`,
    });
    invalidateLoanBoards(); // disbursement moves the case on the Task Manager / list
    invalidatePendingCount();
    setMsg("First disbursement saved — the 45-day clock has started.");
    setEditing(null);
    await onChanged();
    setBusy(false);
  }

  async function saveReview(next: "approved" | "rejected") {
    if (busy) return;
    setBusy(true); setError(null); setMsg(null);
    const me = getBusiness();
    const { error: e } = await supabase()
      .from("epc_applications")
      .update({
        completion_docs_status: next,
        completion_reviewed_at: new Date().toISOString(),
        completion_reviewed_by: me?.contact_name || "admin",
      })
      .eq("id", loan.id);
    if (e) { setError("Couldn't save the review — " + reviewError(e.message)); setBusy(false); return; }
    await logLoanActivity(loan.id, "status_change", {
      detail: next === "approved"
        ? "Completion documents reviewed and approved — 2nd disbursement unlocked"
        : "Completion documents rejected — resubmission required",
    });
    setMsg(next === "approved" ? "Documents approved." : "Documents rejected.");
    await onChanged();
    setBusy(false);
  }

  async function saveSecond() {
    if (busy) return;
    const amt = Number(secondAmt);
    if (!Number.isFinite(amt) || amt <= 0) { setError("Enter a valid second disbursement amount."); return; }
    // The 2nd must be exactly sanctioned − (1st + its charges).
    if (loan.sanctioned_amount != null) {
      const s = Number(loan.sanctioned_amount), f = Number(loan.first_disbursement_amount ?? 0), c = firstCharges(loan);
      const expected = s - f - c;
      if (Math.round(amt * 100) !== Math.round(expected * 100)) {
        setError(
          `The second disbursement should be ${fmtRupeesExact(expected)} — approved ${fmtRupeesExact(s)} − 1st disbursement ${fmtRupeesExact(f)} − charges ${fmtRupeesExact(c)}. Please check again.`,
        );
        return;
      }
    }
    setBusy(true); setError(null); setMsg(null);
    const { error: e } = await supabase()
      .from("epc_applications")
      .update({ second_disbursement_amount: amt, second_disbursement_date: secondDate, ...reviewPatch("disb2") })
      .eq("id", loan.id);
    if (e) { setError("Couldn't save — " + reviewError(e.message)); setBusy(false); return; }
    await logLoanActivity(loan.id, "status_change", {
      detail: `Second disbursement ${fmtRupeesExact(amt)} on ${fmtDate(secondDate)}`,
    });
    invalidateLoanBoards(); // 2nd disbursement moves the case on the Task Manager / list
    invalidatePendingCount();
    setMsg("Second disbursement saved.");
    setEditing(null);
    await onChanged();
    setBusy(false);
  }

  // Pendings gate: nothing here opens for the team until the admin has approved
  // the approval details (the DB trigger refuses the writes too).
  if (!reviewOpen(loan, "approval")) return <LockNote what="approval details" />;

  const admin = isMainAdmin(getBusiness());
  const sanctioned = loan.sanctioned_amount != null ? Number(loan.sanctioned_amount) : null;
  const firstSaved = loan.first_disbursement_amount != null;
  const secondSaved = loan.second_disbursement_amount != null;
  // No disbursement is allowed until a lender has APPROVED the application.
  const isApproved = ["approved", "rfd", "sent_to_nbfc", "disbursed"].includes(String(loan.status));
  // The 1st-disbursement entry opens once both Tranche-1 documents are uploaded
  // (or it was already recorded) AND the application is approved.
  const tranche1Complete = isApproved && (firstSaved || (t1Total > 0 && t1Uploaded >= t1Total));
  const remaining = remainingAmount(sanctioned, loan.first_disbursement_amount, firstCharges(loan));
  const typedCharges = firstCharges(charges);
  const docsReview: string | null = loan.completion_docs_status ?? null;
  const allDocsIn = docsUploaded >= docsTotal;
  const t2Reopened = tranche2Lock(loan).reopened;
  const secondUnlocked = docsReview === "approved";
  const showFirst = part !== "second";
  const showSecond = part !== "first";
  // The 2nd tranche opens for the team once the admin approved the 1st disbursement.
  const secondOpen = reviewOpen(loan, "disb1");
  // A saved tranche is read-only while it waits for the admin's check and once
  // checked; the team can correct it only when sent back, the main admin with Edit.
  const lockedFor = (item: ReviewItem, saved: boolean) =>
    saved && (admin ? reviewState(loan, item) != null && editing !== item : !canEditReview(loan, item));
  const firstLocked = lockedFor("disb1", firstSaved);
  const secondLocked = lockedFor("disb2", secondSaved);
  const bar = (item: ReviewItem) => (
    <ReviewBar loan={loan} item={item} onDecided={() => void onChanged()}
      onEdit={admin && editing !== item ? () => setEditing(item) : undefined} />
  );

  const inputCls =
    "w-full border border-cc-line rounded-[8px] px-3 py-2.5 text-[14px] " +
    "focus:border-cc-blue outline-none bg-white";

  return (
    <div>
      {!isApproved && (
        <div className="mt-5 rounded-[8px] border border-warn-line bg-warn-wash px-4 py-3 text-[13px] text-warn-ink">
          This application is not approved yet. Disbursement opens only after a lender approves it (which requires the documents to have been sent).
        </div>
      )}

      {showFirst && (
        <>
          {(admin || !firstLocked) && (
            <Section title="1st tranche documents">
              <p className="text-[13px] text-cc-muted mb-3">
                {loan.approved_lender === "solfin"
                  ? "Upload the Feasibility Report. Once it's in, the 1st-disbursement entry below opens."
                  : "Upload the Feasibility Report and MMR / Advance Receipt. Once both are in, the 1st-disbursement entry below opens."}
              </p>
              <CompletionDocsSection
                applicationId={loan.id}
                uploadedBy="admin"
                mode="tranche1"
                noAdvanceReceipt={loan.approved_lender === "solfin"}
                onCountChange={(u, t) => { setT1Uploaded(u); setT1Total(t); }}
              />
            </Section>
          )}

          {firstSaved && bar("disb1")}

          <Section title="1st disbursement">
            {firstLocked ? (
              <div className="max-w-[520px]">
                <KV k="Amount" v={fmtRupeesExact(loan.first_disbursement_amount)} />
                <KV k="Date" v={fmtDate(loan.first_disbursement_date)} />
                {FIRST_CHARGES.map((c) => <KV key={c.key} k={c.label} v={fmtRupeesExact(loan[c.key] ?? 0)} />)}
                <KV k="Remaining (pending)" v={fmtRupeesExact(remaining)} />
                <KV k="Deadline (45 days)" v={fmtDate(loan.disbursement_deadline)} />
              </div>
            ) : !tranche1Complete ? (
              <p className="text-[13px] text-warn-ink bg-warn-wash border border-warn-line rounded-[8px] px-3 py-2">
                {!isApproved
                  ? "The application must be approved by a lender before the 1st disbursement can be entered."
                  : loan.approved_lender === "solfin"
                  ? "Upload the Feasibility Report above to open the 1st disbursement."
                  : "Upload both Tranche-1 documents above to open the 1st disbursement."}
              </p>
            ) : (
              <>
                {firstSaved ? (
                  <div className="mb-3 text-[12px] text-cc-muted">
                    Deadline (45 days): <span className="font-semibold text-cc-ink">{fmtDate(loan.disbursement_deadline)}</span>
                    {" · "}Remaining (pending): <span className="font-semibold text-cc-ink">{fmtRupeesExact(remaining)}</span>
                  </div>
                ) : (
                  <p className="text-[13px] text-cc-muted mb-3">
                    Entering the first disbursement starts the {DISBURSEMENT_WINDOW_DAYS}-day completion clock from the date below.
                  </p>
                )}
                <div className="grid sm:grid-cols-2 gap-3 max-w-[640px]">
                  <label className="block">
                    <span className="block text-[12px] text-cc-muted mb-1">First disbursement amount</span>
                    <input type="text" inputMode="decimal" className={inputCls} placeholder="0"
                      value={firstAmt} onChange={(e) => setFirstAmt(amountInput(e.target.value))} />
                  </label>
                  <div>
                    <p className="text-[12px] text-cc-muted mb-1">Date</p>
                    <DateField className={inputCls} value={firstDate} onChange={(iso) => setFirstDate(iso)} ariaLabel="First disbursement date" />
                  </div>
                  {FIRST_CHARGES.map((c) => (
                    <label key={c.key} className="block">
                      <span className="block text-[12px] text-cc-muted mb-1">{c.label}</span>
                      <input type="text" inputMode="decimal" className={inputCls} placeholder="0"
                        value={charges[c.key]} onChange={(e) => { const v = amountInput(e.target.value); setCharges((p) => ({ ...p, [c.key]: v })); }} />
                    </label>
                  ))}
                </div>
                {sanctioned != null && firstAmt && Number(firstAmt) > 0 && (
                  <p className="text-[12px] text-cc-muted mt-2">
                    Remaining after this: <span className="font-semibold text-cc-ink">{fmtRupeesExact(remainingAmount(sanctioned, Number(firstAmt), typedCharges))}</span>
                  </p>
                )}
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => void saveFirst()} disabled={busy}
                    className="px-4 py-2 bg-cc-green text-white rounded-[8px] text-[13px] font-semibold hover:bg-cc-green-hover disabled:opacity-60">
                    {busy ? "Saving…" : firstSaved ? "Update first disbursement" : "Save first disbursement"}
                  </button>
                  {editing === "disb1" && (
                    <button type="button" onClick={() => setEditing(null)} disabled={busy}
                      className="px-4 py-2 bg-white border border-cc-line text-cc-muted rounded-[8px] text-[13px] font-semibold hover:bg-cc-wash disabled:opacity-60">
                      Cancel
                    </button>
                  )}
                </div>
              </>
            )}
          </Section>
        </>
      )}

      {showSecond && firstSaved && !secondOpen && <LockNote what="1st disbursement" />}

      {showSecond && (secondOpen || !firstSaved) && (
        <>
          {/* Completion docs — only meaningful once the clock is running. */}
          {(admin || !secondLocked) && (
            <Section title="Completion documents" summary={`${docsUploaded}/${docsTotal}`}>
              {!firstSaved ? (
                <p className="text-[13px] text-cc-muted">
                  Enter the first disbursement to begin collecting completion documents.
                </p>
              ) : (
                <>
                  <p className="text-[13px] text-cc-muted mb-4">
                    Collected from the customer. The EPC can upload these too — same slots.
                  </p>
                  <CompletionDocsSection
                    applicationId={loan.id}
                    uploadedBy="admin"
                    mode="tranche2"
                    onCountChange={(u, t) => { setDocsUploaded(u); setDocsTotal(t); }}
                  />
                </>
              )}
            </Section>
          )}

          {/* Admin review — gate for the 2nd disbursement. */}
          {firstSaved && (admin || !secondLocked) && (
            <Section title="Documents review">
              <div className="max-w-[520px]">
                <KV k="Status" v={docsReview ? docsReview[0].toUpperCase() + docsReview.slice(1) : "Not reviewed"} />
                {loan.completion_reviewed_at && (
                  <KV k="Reviewed" v={`${fmtDate(loan.completion_reviewed_at)}${loan.completion_reviewed_by ? ` · ${loan.completion_reviewed_by}` : ""}`} />
                )}
                {/* The EPC's Send locks its documents (0138); Message to EPC reopens them. */}
                {loan.tranche2_submitted_at && <KV k="Sent by EPC" v={fmtDate(loan.tranche2_submitted_at)} />}
                {t2Reopened.length > 0 && <KV k="Reopened for EPC" v={t2Reopened.map(completionLabel).filter(Boolean).join(", ")} />}
              </div>
              {!allDocsIn && docsReview !== "approved" && (
                <p className="text-[12px] text-warn-ink mt-2">
                  All {docsTotal} completion documents must be uploaded before review.
                </p>
              )}
              <div className="flex gap-2 mt-3 flex-wrap">
                {/* Email the 2nd-tranche completion docs to the lender who approved
                    this loan (opens the editable email popup). */}
                {loan.approved_lender && (
                  <button
                    type="button"
                    disabled={busy || !allDocsIn}
                    onClick={() => setEmailOpen(true)}
                    title={allDocsIn ? "Email the completion documents to the lender" : "Upload all completion documents first"}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] text-[13px] font-semibold bg-cc-green text-white hover:bg-cc-green-hover disabled:opacity-50"
                  >
                    {I.mail}
                    Email to {lenderName(loan.approved_lender) || "lender"}
                  </button>
                )}
                <StatusBtn kind="approve" busy={busy || !allDocsIn} onClick={() => void saveReview("approved")}>
                  Approve documents
                </StatusBtn>
                <StatusBtn kind="danger" busy={busy || !allDocsIn} onClick={() => void saveReview("rejected")}>
                  Reject
                </StatusBtn>
              </div>
            </Section>
          )}

          {secondSaved && bar("disb2")}

          {/* 2nd disbursement — unlocked by an approved review. */}
          {firstSaved && (
            <Section title="2nd disbursement">
              {secondLocked ? (
                <div className="max-w-[520px]">
                  <KV k="Amount" v={fmtRupeesExact(loan.second_disbursement_amount)} />
                  <KV k="Date" v={fmtDate(loan.second_disbursement_date)} />
                </div>
              ) : !secondUnlocked && !secondSaved ? (
                <p className="text-[13px] text-cc-muted">
                  Available once the completion documents are reviewed and approved above.
                </p>
              ) : (
                <>
                  <p className="text-[13px] text-cc-muted mb-3">
                    Pending after the first disbursement: <span className="font-semibold text-cc-ink">{fmtRupeesExact(remaining)}</span>
                  </p>
                  <div className="grid sm:grid-cols-2 gap-3 max-w-[640px]">
                    <label className="block">
                      <span className="block text-[12px] text-cc-muted mb-1">Second disbursement amount</span>
                      <input type="text" inputMode="decimal" className={inputCls} placeholder="0"
                        value={secondAmt} onChange={(e) => setSecondAmt(amountInput(e.target.value))} />
                    </label>
                    <div>
                      <p className="text-[12px] text-cc-muted mb-1">Date</p>
                      <DateField className={inputCls} value={secondDate} onChange={(iso) => setSecondDate(iso)} ariaLabel="Second disbursement date" />
                    </div>
                  </div>
                  <div className="mt-4 flex gap-2">
                    <button type="button" onClick={() => void saveSecond()} disabled={busy}
                      className="px-4 py-2 bg-cc-green text-white rounded-[8px] text-[13px] font-semibold hover:bg-cc-green-hover disabled:opacity-60">
                      {busy ? "Saving…" : secondSaved ? "Update second disbursement" : "Save second disbursement"}
                    </button>
                    {editing === "disb2" && (
                      <button type="button" onClick={() => setEditing(null)} disabled={busy}
                        className="px-4 py-2 bg-white border border-cc-line text-cc-muted rounded-[8px] text-[13px] font-semibold hover:bg-cc-wash disabled:opacity-60">
                        Cancel
                      </button>
                    )}
                  </div>
                </>
              )}
            </Section>
          )}
        </>
      )}

      {msg && <p className="text-[13px] text-cc-green mt-3">{msg}</p>}
      {error && <p className="text-[13px] text-red-600 mt-3">{error}</p>}

      <EmailComposerModal
        open={emailOpen}
        onClose={() => setEmailOpen(false)}
        endpoint={`/api/admin/loan-app/${loan.id}/send-to-lender`}
        extraParams={{ scope: "completion" }}
        defaultLender={(loan.approved_lender as string) ?? null}
        title="Email completion documents"
        onSent={() => { setEmailOpen(false); setMsg("Completion documents emailed to the lender."); }}
      />
    </div>
  );
}
