"use client";

// "From bill photo" (Partner Portal v2) — the customer's electricity bill to a
// draft quotation in under 30 seconds: take or choose a photo (or a PDF) → the
// bill is read (lib/bill-quote readBill) → review the customer, units, bill, the
// suggested size and the price per kW, with the total, the central subsidy and
// the EMI against the current bill → "Create quotation" saves a draft
// (lib/quotes saveQuote) and opens it in the editor — or, for an EPC with its own
// custom template ready, "Custom template" opens that with the bill's customer and
// size filled in (lib/quote-prefill). Shown on Quotations to a login that may work
// (canWork) on the demo EPC (portalV2).
// Flow v3 (Sustera, 19/12/2026): opened from NewQuoteChooser with the template
// already picked — Simple saves the draft (a lead's id with it, onCreated says what
// next), Custom hands the details to the customer form (onCustom). A lead's name
// and mobile (prefill) stay over the bill's.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NAVY } from "@/components/partner/PartnerShell";
import LockedAction from "@/components/partner/LockedAction";
import { showPlanLock } from "@/components/partner/PlanLock";
import Modal, { OVERLAY } from "@/components/ui/Modal";
import { getBusiness } from "@/lib/auth";
import { PLAN_LOCKED_MSG, planLocked } from "@/lib/subscription";
import { input, decimal, digits, Field, Toggle } from "@/components/quotation/form-kit";
import { fetchKyc, fetchOrgSettings } from "@/lib/org-settings";
import { cachedQuotes, saveQuote, type QuoteRow } from "@/lib/quotes";
import { stateOfGstin } from "@/lib/india-states";
import { fmtRupees } from "@/lib/money";
import { MOBILE_RE } from "@/lib/validators";
import { billFigures, billQuoteDoc, defaultPricePerKw, readBill, suggestKw, unitsPerKwMonth, type BillQuoteFields } from "@/lib/bill-quote";
import type { OrgProfile } from "@/lib/org-profile";
import { isFlowV3, type QuoteTemplate } from "@/lib/quotation-template";
import { customState } from "@/lib/custom-template";
import { handQuotePrefill, type QuotePrefill } from "@/lib/quote-prefill";

type Draft = {
  name: string; mobile: string; address: string; discom: string;
  units: string; bill: string; domestic: boolean;
  per_kw: string | null; // units a kW makes a month; null = the state's starting figure
  kw: string | null;     // null = follows the units
  price: string | null;  // null = the default price per kW
  state: string; k_number: string; sanctioned_kw: number | null; pincode: string;
};

// keep: what stays over the bill's — the mobile typed, a lead's name.
const draftOf = (b: BillQuoteFields | null, keep: { mobile?: string; name?: string | null } = {}): Draft => ({
  name: keep.name || b?.name || "", mobile: keep.mobile ?? "", address: b?.address ?? "", discom: b?.discom ?? "",
  units: b?.units != null ? String(b.units) : "", bill: b?.bill != null ? String(b.bill) : "",
  domestic: b?.domestic ?? true, per_kw: null, kw: null, price: null,
  state: b?.state ?? "", k_number: b?.k_number ?? "", sanctioned_kw: b?.sanctioned_kw ?? null, pincode: b?.pincode ?? "",
});

export default function BillToQuote({ quotes, tpl, template, prefill = null, onCustom, onCreated, onClose }: {
  quotes?: QuoteRow[];             // for the default price per kW; not given = the tab's kept list, if any (no read)
  tpl: QuoteTemplate | null;
  template?: "simple" | "custom";  // flow v3: picked before the bill
  prefill?: QuotePrefill | null;   // flow v3: a lead's details (and id)
  onCustom?: (p: QuotePrefill) => void;
  onCreated?: (r: QuoteRow) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const v3 = isFlowV3(tpl);
  // The EPC's own template, ready to use, beside the Simple one (flow v3 picks one before the bill).
  const custom = !template && !!tpl && !v3 && customState(tpl) === "ready";
  const past = useMemo(() => quotes ?? cachedQuotes() ?? [], [quotes]);
  const [step, setStep] = useState<"pick" | "reading" | "review">("pick");
  const [preview, setPreview] = useState<string | null>(null);
  const [d, setD] = useState<Draft>(() => draftOf(null, { mobile: prefill?.mobile ?? "", name: prefill?.name }));
  const [org, setOrg] = useState<OrgProfile | null>(null);
  const [gstState, setGstState] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const titleId = useId();

  // The EPC's preferences and state — cached reads the editor opened next shares.
  useEffect(() => {
    fetchOrgSettings().then(setOrg, () => setError("Couldn't load your quotation preferences. Please refresh."));
    fetchKyc().then((k) => setGstState(stateOfGstin(k.gstin_number)), () => {});
  }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  async function read(file: File) {
    setError(null); setStep("reading");
    setPreview(file.type.startsWith("image/") ? URL.createObjectURL(file) : null);
    let got: BillQuoteFields | null = null;
    try { got = await readBill(file); } catch (e) { setError((e as Error).message); }
    setD((p) => draftOf(got, { mobile: p.mobile, name: prefill?.name }));
    setStep("review");
  }
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); };
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { setD((p) => ({ ...p, [k]: v })); setError(null); };

  const epcState = gstState || org?.state || "";
  const perKwText = d.per_kw ?? String(unitsPerKwMonth(d.state || org?.state || null));
  const autoKw = suggestKw(Number(d.units) || null, Number(perKwText) || 0, d.sanctioned_kw);
  const kwText = d.kw ?? (autoKw ? String(autoKw) : "");
  const defPrice = useMemo(() => defaultPricePerKw(org, d.domestic ? "residential" : "commercial", past), [org, d.domestic, past]);
  const priceText = d.price ?? (defPrice ? String(defPrice) : "");
  const doc = useMemo(() => billQuoteDoc(org, {
    domestic: d.domestic, name: d.name, mobile: d.mobile, address: d.address, discom: d.discom,
    state: d.state, k_number: d.k_number, sanctioned_kw: d.sanctioned_kw,
    kw: Number(kwText) || 0, price_per_kw: Number(priceText) || 0,
  }), [org, d, kwText, priceText]);
  const fig = useMemo(() => billFigures(doc, Number(d.bill) || 0), [doc, d.bill]);

  function problem(): string | null {
    if (!d.name.trim()) return "Enter the customer's name.";
    if (d.mobile && !MOBILE_RE.test(d.mobile)) return "Enter a valid 10-digit mobile.";
    if (!(doc.kw > 0)) return "Enter the system size (kW).";
    return null;
  }

  // The custom template opens with the bill's customer and size (its own form asks the rest).
  function toCustom() {
    const p = problem();
    if (p) { setError(p); return; }
    const handed: QuotePrefill = {
      name: d.name, mobile: d.mobile, address: d.address, kw: doc.kw, discom: d.discom, state: d.state, k_number: d.k_number, cost: fig.total || null,
      pincode: d.pincode, sanctioned_kw: d.sanctioned_kw, domestic: d.domestic,
      city: prefill?.city, email: prefill?.email, lead_id: prefill?.lead_id, lead_won: prefill?.lead_won,
    };
    if (onCustom) { onCustom(handed); return; }
    handQuotePrefill(handed);
    router.push(`/dashboard/quotation?segment=${d.domestic ? "residential" : "commercial"}`);
  }

  async function create() {
    const p = problem() ?? (doc.price > 0 ? null : "Enter the price per kW.");
    if (p) { setError(p); return; }
    setBusy(true); setError(null);
    try {
      const saved = await saveQuote(null, doc, "draft", epcState, prefill?.lead_id ?? null);
      if (onCreated) onCreated(saved); else router.push(`/dashboard/quotes/${saved.id}`);
    } catch (e) {
      const m = (e as { message?: string })?.message || "";
      setError(/row-level|42501|permission denied/i.test(m) ? "You don't have access to make quotations." : m || "Couldn't save the quotation.");
      setBusy(false);
    }
  }

  const tile = "flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-line bg-white py-9 text-[14px] font-semibold text-cc-ink hover:border-navy hover:bg-[#f7f9fd]";
  const icon = { width: 26, height: 26, viewBox: "0 0 24 24", fill: "none", stroke: NAVY, strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

  return (
    // Escape, ✕, Cancel and the overlay press all wait while the quotation saves.
    <Modal onClose={onClose} busy={busy} closeOnBackdrop="mousedown" closeOnEscape overlayClassName={OVERLAY.soft}
      className="bg-white rounded-2xl shadow-xl w-full max-w-[640px] max-h-[92vh] overflow-y-auto p-6" aria-labelledby={titleId}>
      <div className="flex items-center justify-between mb-4">
        <div id={titleId} className="text-[17px] font-display font-bold text-cc-ink">Quotation from bill</div>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-lg text-text-muted hover:bg-bg-soft">✕</button>
      </div>

      <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={pick} />

      {step === "pick" && (
        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={() => camRef.current?.click()} className={tile}>
            <svg {...icon}><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" /><circle cx="12" cy="13" r="3.5" /></svg>
            Take photo
          </button>
          <button type="button" onClick={() => fileRef.current?.click()} className={tile}>
            <svg {...icon}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M12 18v-6" /><path d="m9 15 3-3 3 3" /></svg>
            Choose file
          </button>
        </div>
      )}

      {step === "reading" && (
        <div className="flex flex-col items-center gap-4 py-6">
          {preview && <img src={preview} alt="" className="max-h-[240px] max-w-full rounded-xl border border-line object-contain" />}
          <span className="flex items-center gap-2 text-[13.5px] text-text-mid">
            <span className="w-4 h-4 rounded-full border-2 border-navy/30 border-t-navy animate-spin" /> Reading…
          </span>
        </div>
      )}

      {step === "review" && (
        <>
          <fieldset disabled={busy} className="grid sm:grid-cols-2 gap-3">
            <Field l="Customer name" req={!v3}><input className={input} value={d.name} onChange={(e) => set("name", e.target.value)} /></Field>
            <Field l="Mobile"><input className={input} inputMode="numeric" autoFocus value={d.mobile} onChange={(e) => set("mobile", digits(e.target.value).slice(0, 10))} placeholder="10-digit mobile" /></Field>
            <div className="sm:col-span-2">
              <Field l="Address"><textarea className={input + " min-h-[60px]"} value={d.address} onChange={(e) => set("address", e.target.value)} /></Field>
            </div>
            <Field l="DISCOM"><input className={input} value={d.discom} onChange={(e) => set("discom", e.target.value)} /></Field>
            <Field l="Connection">
              <div className="flex gap-2">
                <Toggle label="Domestic" on={d.domestic} onClick={() => set("domestic", true)} grow />
                <Toggle label="Non-domestic" on={!d.domestic} onClick={() => set("domestic", false)} grow />
              </div>
            </Field>
            <Field l="Units / month"><input className={input} inputMode="decimal" value={d.units} onChange={(e) => set("units", decimal(e.target.value))} /></Field>
            <Field l="Current bill ₹ / month"><input className={input} inputMode="decimal" value={d.bill} onChange={(e) => set("bill", decimal(e.target.value))} /></Field>
            <Field l="Units per kW / month"><input className={input} inputMode="decimal" value={perKwText} onChange={(e) => { set("per_kw", decimal(e.target.value)); set("kw", null); }} /></Field>
            <Field l="System size (kW)" req={!v3}><input className={input} inputMode="decimal" value={kwText} onChange={(e) => set("kw", decimal(e.target.value))} /></Field>
            <Field l="Price per kW ₹ (before GST)" req={!v3}><input className={input} inputMode="decimal" value={priceText} onChange={(e) => set("price", decimal(e.target.value))} /></Field>
          </fieldset>

          <div className="mt-5 rounded-2xl border border-line bg-bg-soft p-4">
            <Sum l="Total (incl. GST)" v={fig.total} strong={!fig.subsidy} />
            {fig.subsidy > 0 && (
              <>
                <Sum l="Central subsidy" v={-fig.subsidy} />
                <Sum l="After subsidy" v={fig.pays} strong />
              </>
            )}
            {fig.pays > 0 && (
              <table className="w-full text-[13px] mt-3">
                <thead>
                  <tr className="text-left text-[11.5px] uppercase tracking-wide text-text-muted">
                    <th className="py-1.5 font-semibold">EMI</th>
                    <th className="py-1.5 font-semibold text-right">Per month</th>
                    <th className="py-1.5 font-semibold text-right">Saving / month</th>
                  </tr>
                </thead>
                <tbody>
                  {fig.emis.map((e) => (
                    <tr key={e.years} className="border-t border-line">
                      <td className="py-1.5 text-text-mid">{e.years} {e.years === 1 ? "year" : "years"}</td>
                      <td className="py-1.5 text-right font-semibold text-text">{fmtRupees(e.emi)}</td>
                      <td className={"py-1.5 text-right font-semibold " + (e.saving == null ? "text-text-muted" : e.saving >= 0 ? "text-cc-green" : "text-red-600")}>
                        {e.saving == null ? "—" : e.saving < 0 ? `- ${fmtRupees(-e.saving)}` : fmtRupees(e.saving)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {error && <p className="text-[13px] text-red-600 mt-3">{error}</p>}

      {step === "review" && (
        <div className="flex items-center gap-2 mt-5">
          <button type="button" onClick={() => { setError(null); setStep("pick"); }} disabled={busy}
            className="px-3 py-2 rounded-xl text-[13.5px] font-semibold text-navy hover:bg-bg-soft disabled:opacity-60">Retake</button>
          <button type="button" onClick={onClose} disabled={busy} className="ml-auto px-4 py-2.5 rounded-xl text-[13.5px] font-semibold text-text-mid hover:bg-bg-soft">Cancel</button>
          {custom && (
            <button type="button" onClick={toCustom} disabled={busy}
              className="px-4 py-2.5 rounded-xl border border-line bg-white text-[13.5px] font-semibold text-cc-ink hover:bg-bg-soft disabled:opacity-60">
              Custom template
            </button>
          )}
          <button type="button" onClick={() => (template === "custom" ? toCustom() : void create())} disabled={busy || !org}
            className="px-5 py-2.5 rounded-xl text-white text-[13.5px] font-semibold disabled:opacity-60" style={{ background: NAVY }}>
            {busy ? "Creating…" : custom ? "Simple template" : "Create quotation"}
          </button>
        </div>
      )}
    </Modal>
  );
}

/** Quotations' toolbar button that opens this (outside the plan: a lock, and the plan pop-up). */
export function BillButton({ label, onClick }: { label: string; onClick: () => void }) {
  return planLocked(getBusiness(), "bill_photo") ? (
    <LockedAction label={label} why={PLAN_LOCKED_MSG} onClick={() => showPlanLock("Quotation from bill photo")}
      className="h-11 px-4 inline-flex items-center gap-2 rounded-xl border border-line bg-white text-[13.5px] font-semibold text-text-muted whitespace-nowrap" />
  ) : (
    <button type="button" onClick={onClick}
      className="h-11 px-4 rounded-xl border border-line bg-white text-[13.5px] font-semibold text-cc-ink hover:bg-bg-soft whitespace-nowrap">
      {label}
    </button>
  );
}

function Sum({ l, v, strong }: { l: string; v: number; strong?: boolean }) {
  return (
    <div className={"flex items-center justify-between gap-3 py-1 " + (strong ? "text-[15px] font-bold text-cc-ink" : "text-[13.5px] text-text")}>
      <span className={strong ? "" : "text-text-mid"}>{l}</span>
      <span className="whitespace-nowrap">{v < 0 ? `- ${fmtRupees(-v)}` : fmtRupees(v)}</span>
    </div>
  );
}
