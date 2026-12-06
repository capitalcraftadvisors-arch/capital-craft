"use client";

// A feature outside the EPC's plan (lib/subscription planLocked — for now the demo
// EPC only): a locked tab shows <PlanLockedPanel/>, a locked button opens the same
// in a pop-up (showPlanLock), and the plan cards' Upgrade opens showPlanUpgrade.
// Each names the plan that unlocks it, with "Request <plan>" (the EPC's owner or an
// Admin login — the request waits in the main admin's Pendings, lib/plan-requests)
// and Admin's Call / WhatsApp.
// <PlanLockHost/> sits once in PartnerShell. It also shows "Profile Under Review"
// when "Apply for loan" is pressed before the EPC is approved (showLoanReview).

import { useEffect, useState, type ReactNode } from "react";
import Modal from "@/components/ui/Modal";
import { CC_ADMIN } from "@/app/dashboard/_parts/rows";
import { waTel, waUrl } from "@/lib/wa-link";
import { inrPlain } from "@/lib/money";
import { fmtDate } from "@/lib/dates";
import { PLAN_LOCKED_MSG, PLAN_NAME, PLAN_PRICE, planOf, planOn, planRank, type PlanKey } from "@/lib/subscription";
import { fetchPlanRequest, onPlanRequest, requestPlan, type PlanRequest } from "@/lib/plan-requests";
import { canManageOrg } from "@/lib/epc-roles";
import { getBusiness, LOAN_LOCKED_MSG, LOAN_REVIEW_TITLE } from "@/lib/auth";

type Shown = { kind: "plan"; what: string; need: PlanKey } | { kind: "upgrade"; plan: PlanKey } | { kind: "review" };
let show: ((s: Shown | null) => void) | null = null;

/** Opens the pop-up for a locked feature (its name, e.g. "WhatsApp") and the first plan that has it. */
export function showPlanLock(what: string, need: PlanKey = "max"): void {
  show?.({ kind: "plan", what, need });
}

/** "Upgrade" on a plan card. */
export function showPlanUpgrade(plan: PlanKey): void {
  show?.({ kind: "upgrade", plan });
}

/** "Apply for loan" before the EPC is approved. */
export function showLoanReview(): void {
  show?.({ kind: "review" });
}

/** May the signed-in login ask for `plan`? (On the plans, owner / Admin, a plan above its own.) */
export function canRequestPlan(plan: PlanKey): boolean {
  const me = getBusiness();
  return planOn(me) && canManageOrg(me) && planRank(plan) > planRank(planOf(me));
}

/** The EPC's pending plan request (undefined while reading); follows one sent from this page. */
export function usePlanRequest(on = true): PlanRequest | null | undefined {
  const [req, setReq] = useState<PlanRequest | null | undefined>(undefined);
  useEffect(() => {
    if (!on) return;
    let live = true;
    fetchPlanRequest().then((r) => { if (live) setReq(r); }, () => { if (live) setReq(null); });
    const off = onPlanRequest((r) => setReq(r));
    return () => { live = false; off(); };
  }, [on]);
  return req;
}

/** Does a pending request already cover `plan`? */
export const requestCovers = (req: PlanRequest | null | undefined, plan: PlanKey) => !!req && planRank(req.plan) >= planRank(plan);

/** "Max and Ultra" / "Ultra". */
const plansFrom = (need: PlanKey) => (need === "max" ? "the Max and Ultra plans" : "the Ultra plan");
const priceOf = (p: PlanKey) => (PLAN_PRICE[p].now ? `₹${inrPlain(PLAN_PRICE[p].now)} / month` : "Free");

const ICONS = {
  lock: <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
  up: <><path d="M12 19V5" /><path d="m5 12 7-7 7 7" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
};
const BTN = "inline-flex items-center h-9 px-3.5 rounded-lg text-[13px] font-semibold";

/** "Request Max" — or, once asked, the request sent and its date. `exact`: only a request for this very plan counts. */
function RequestAction({ plan, exact }: { plan: PlanKey; exact: boolean }) {
  const req = usePlanRequest();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    setBusy(true); setError(null);
    const res = await requestPlan(plan);
    setBusy(false);
    if ("error" in res) setError(res.error);
  }
  if (req && (exact ? req.plan === plan : requestCovers(req, plan))) {
    return (
      <div role="status" className="mt-5 flex items-start gap-3 rounded-xl border border-cc-line bg-cc-wash px-4 py-3 text-left">
        <span aria-hidden className="mt-0.5 w-6 h-6 shrink-0 rounded-full bg-gradient-to-br from-emerald-400 to-cc-green text-white grid place-items-center shadow-sm">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
        </span>
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold text-cc-ink">{PLAN_NAME[req.plan]} requested · {fmtDate(req.created_at)}</span>
          <span className="block text-[13px] text-text-mid">The Capital Craft team will contact you.</span>
        </span>
      </div>
    );
  }
  return (
    <div className="mt-5">
      <button type="button" onClick={() => void send()} disabled={busy || req === undefined}
        className="w-full h-11 rounded-xl bg-navy text-white text-[14px] font-semibold shadow-sm hover:bg-navy-hover hover:shadow-md transition-[background-color,box-shadow] duration-150 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2">
        {busy ? "Sending…" : `Request ${PLAN_NAME[plan]}`}
      </button>
      {error && <p role="alert" className="mt-2 text-[12.5px] text-red-600">{error}</p>}
    </div>
  );
}

/** An icon, a title, its lines, the request (when this login may ask), and Admin's Call / WhatsApp. */
function Body({ icon, title, lines, request, exact = false, waText, titleId }: {
  icon: ReactNode; title: string; lines: string[]; request: PlanKey | null; exact?: boolean; waText: string; titleId: string;
}) {
  const r = CC_ADMIN;
  return (
    <>
      <div className="mx-auto w-12 h-12 rounded-full bg-navy-tint text-navy grid place-items-center">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{icon}</svg>
      </div>
      <h2 id={titleId} className="mt-3 font-display text-[19px] font-bold text-navy-ink">{title}</h2>
      {lines.map((l) => <p key={l} className="mt-1 text-[14px] text-text-mid">{l}</p>)}
      {request && <RequestAction plan={request} exact={exact} />}
      <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-white px-3.5 py-2.5 text-left">
        <span className="text-[14px] font-semibold text-text">{r.name}</span>
        <span className="flex items-center gap-2">
          <a href={`tel:+${r.phone}`} className={`${BTN} border border-line text-navy hover:bg-navy-soft`}>Call</a>
          <a href={waUrl(waTel(r.phone), waText)} target="_blank" rel="noopener noreferrer" className={`${BTN} bg-whatsapp text-white hover:brightness-110`}>WhatsApp</a>
        </span>
      </div>
    </>
  );
}

// `request`: offer "Request <plan>" (off for a page that isn't built yet).
const lockBody = (what: string, need: PlanKey, titleId: string, request: boolean) => {
  const ask = request && canRequestPlan(need) ? need : null;
  return (
    <Body icon={ICONS.lock} title={`${what} is locked`} titleId={titleId} request={ask}
      lines={[`Available on ${plansFrom(need)}.`, ...(ask ? [] : [PLAN_LOCKED_MSG])]}
      waText={`Hi, I'd like to unlock ${what} on my Capital Craft partner portal.`} />
  );
};

/** A locked tab's page; `request` = offer the plan (a built feature). */
export function PlanLockedPanel({ what, need = "max", request = false }: { what: string; need?: PlanKey; request?: boolean }) {
  return (
    <section aria-labelledby="plan-locked-title" className="max-w-md mx-auto mt-4 rounded-2xl border border-line bg-white p-7 text-center shadow-sm">
      {lockBody(what, need, "plan-locked-title", request)}
    </section>
  );
}

/** Mounted once (PartnerShell): shows the pop-up the show* calls ask for. */
export function PlanLockHost() {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    show = setShown;
    return () => { if (show === setShown) show = null; };
  }, []);
  if (!shown) return null;
  const close = () => setShown(null);
  if (shown.kind === "review") {
    return (
      <Modal onClose={close} closeOnEscape aria-labelledby="loan-review-title" aria-describedby="loan-review-text"
        className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 sm:p-7 text-center">
        <div className="mx-auto w-12 h-12 rounded-full bg-navy-tint text-navy grid place-items-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS.clock}</svg>
        </div>
        <h2 id="loan-review-title" className="mt-3 font-display text-[19px] font-bold text-navy-ink">{LOAN_REVIEW_TITLE}</h2>
        <p id="loan-review-text" className="mt-2 text-[14px] text-text-mid">{LOAN_LOCKED_MSG}</p>
        <button type="button" onClick={close} autoFocus className="mt-5 h-10 px-6 rounded-xl bg-navy text-white text-[13.5px] font-semibold hover:bg-navy-hover">
          OK
        </button>
      </Modal>
    );
  }
  const ask = shown.kind === "upgrade" && canRequestPlan(shown.plan) ? shown.plan : null;
  return (
    <Modal onClose={close} closeOnEscape aria-labelledby="plan-lock-title"
      className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 text-center">
      {shown.kind === "plan" ? lockBody(shown.what, shown.need, "plan-lock-title", true) : (
        <Body icon={ICONS.up} title={`Upgrade to ${PLAN_NAME[shown.plan]}`} titleId="plan-lock-title" request={ask} exact
          lines={[priceOf(shown.plan), ...(ask ? [] : [PLAN_LOCKED_MSG])]}
          waText={`Hi, I'd like to upgrade my Capital Craft partner portal to the ${PLAN_NAME[shown.plan]} plan (${priceOf(shown.plan)}).`} />
      )}
      <button type="button" onClick={close} className="mt-5 h-10 px-5 rounded-xl border border-line text-[13.5px] font-semibold text-text-mid hover:bg-bg-soft">
        Close
      </button>
    </Modal>
  );
}
