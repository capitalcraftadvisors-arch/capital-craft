"use client";

// EPC Quotation Builder — fill a short form, download a quotation in the EPC's
// own format (PDF on prod, .docx fallback). The heavy content/format lives in
// the stored template; this page only collects the ~dozen variable values.
// Bijlee Solar's and Sarvatra Energy's templates (their own PDFs) have their own
// forms; gozerobils (Sustera Ventures) builds its quotations in the portal's
// Customer applications. Each download also saves the quotation in Quotations
// (epc_quotes kind 'custom', 0146): /dashboard/quotation?id=<id> opens it again,
// its form as it was, and the next download updates it.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import BackHeader from "@/components/PartnerBackHeader";
import { SectionGate } from "@/components/partner/PartnerShell";
import { authHeaders } from "@/lib/auth";
import { fmtDateIST } from "@/lib/dates";
import { computeCentralSubsidy, stateSubsidyFor } from "@/lib/emi";
import { fetchQuoteTemplate, forgetQuoteTemplate, type QuoteTemplate } from "@/lib/quotation-template";
import { customOf, fetchQuote, saveCustomQuote, type CustomQuote } from "@/lib/quotes";
import { notify } from "@/lib/notify";
import { customState } from "@/lib/custom-template";
import { useCloseOnOutsideClick } from "@/lib/use-close-on-outside-click";
import { markCustomTemplateSeen } from "@/components/partner/CustomTemplateBanner";
import { useQuotePrefill } from "@/lib/quote-prefill";
import SearchableSelect from "@/components/quotation/SearchableSelect";
import {
  NAVY, input, inr, decimal, digits, useKeyNav, useBrandOptions, downloadQuotation, YesNo, Section, Field,
} from "@/components/quotation/form-kit";
import {
  MODULE_BRANDS, INVERTER_BRANDS, ROOF_TYPES, MOUNTS_BY_ROOF,
  ACDB_DCDB_OPTIONS, CABLE_OPTIONS, BATTERY_OPTIONS, SYSTEM_TYPES, BRAND_FIELDS, BIJLEE, SARVATRA,
  SARVATRA_ENERGY, SARVATRA_ENERGY_BOQ, boqField, sarvatraEnergyBoq, sarvatraEnergyTotals, RVS, RVS_BOM, rvsBom, rvsFigures, rvsNoSubsidy,
  POTALIYA, POTALIYA_BOM, potaliyaBom, potaliyaFigures, BANSHIGOVIND, BANSHIGOVIND_MATERIAL, banshigovindLine, STANDARD,
  type BoqRow, type Segment, type BoqCells, type BoqColumn,
} from "@/lib/quotation-brands";


type Form = {
  customer_name: string; pincode: string; city: string; address: string; date: string; quote_no: string;
  kw: string; system_type: string; battery: string; battery_unit: string; total: string;
  subsidised: boolean;
  make_panel: string; make_inverter: string; roof_type: string; make_structure: string;
  make_acdb: string; make_dcdb: string; make_cable: string; make_battery: string;
};
const BATTERY_UNITS = ["V", "Ah", "kWh", "VAh"];
const EMPTY: Form = {
  customer_name: "", pincode: "", city: "", address: "", date: "", quote_no: "", // date: set when a quotation starts
  kw: "", system_type: "Hybrid", battery: "", battery_unit: "V", total: "",
  subsidised: true,
  make_panel: "", make_inverter: "", roof_type: "", make_structure: "",
  make_acdb: ACDB_DCDB_OPTIONS[0], make_dcdb: ACDB_DCDB_OPTIONS[0], make_cable: "Havells", make_battery: "",
};

export default function QuotationBuilderPage() {
  return (
    <AuthGuard allow={["approved"]}>
      <SectionGate section="quotation"><Builder /></SectionGate>
    </AuthGuard>
  );
}

// The EPC's template decides the form (read by the dashboard already — cached).
function Builder() {
  const router = useRouter();
  const [tpl, setTpl] = useState<QuoteTemplate | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => { fetchQuoteTemplate().then(setTpl, () => setFailed(true)); }, []);
  // A saved quotation (?id=) opens with its form as it was saved; null = a new one.
  const [saved, setSaved] = useState<SavedCustom | null | undefined>(undefined);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id");
    if (!id) { setSaved(null); return; }
    fetchQuote(id).then(({ row, doc }) => {
      const c = customOf(doc);
      setSaved(c ? { id: row.id, segment: row.segment, state: c.state } : null);
    }, () => setFailed(true));
  }, []);
  const customers = tpl?.storage_path === SARVATRA.key;
  // No custom template, or it's locked (ready but not unlocked yet) →
  // Quotations, whose "New quotation" says so.
  const locked = !!tpl && customState(tpl) === "locked";
  useEffect(() => {
    if (customers) router.replace("/dashboard");
    else if (tpl === null || locked) router.replace("/dashboard/quotes");
    else if (tpl) markCustomTemplateSeen(tpl);
  }, [customers, tpl, locked, router]);
  if (failed) {
    return (
      <div className="min-h-screen bg-bg-soft">
        <BackHeader />
        <p className="max-w-[900px] mx-auto px-5 sm:px-7 py-8 text-[13px] text-red-600">Couldn&apos;t load the quotation builder. Please refresh.</p>
      </div>
    );
  }
  if (!tpl || customers || locked || saved === undefined) return null;
  if (tpl.storage_path === BIJLEE.key) return <BijleeForm serialNext={tpl.serial_next} saved={saved} />;
  if (tpl.storage_path === SARVATRA_ENERGY.key) return <SarvatraEnergyForm serialNext={tpl.serial_next} saved={saved} />;
  if (tpl.storage_path === RVS.key) return <RvsForm saved={saved} />;
  if (tpl.storage_path === POTALIYA.key) return <PotaliyaForm serialNext={tpl.serial_next} saved={saved} />;
  if (tpl.storage_path === BANSHIGOVIND.key) return <BanshigovindForm saved={saved} />;
  return <Inner saved={saved} />;
}

type SavedCustom = { id: string; segment: Segment; state: CustomQuote["state"] };
// What a download saves besides the PDF's request: the form, the customer, the size, the total and the number.
type Keep = { state: CustomQuote["state"]; customer: CustomQuote["customer"]; kw: number; total: number; quote_no?: string };

// Make the PDF, then save the quotation in Quotations: a new one gets its own
// address (?id=), so the next download updates it instead of adding another.
function useQuotationDownload(saved: SavedCustom | null) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useRef(saved?.id ?? null);
  // The tab it was started from (?segment=), kept once the address changes.
  const [segment] = useState<Segment>(() => saved?.segment
    ?? (new URLSearchParams(window.location.search).get("segment") === "commercial" ? "commercial" : "residential"));
  async function run(body: Record<string, unknown>, keep: Keep) {
    setError(null);
    setBusy(true);
    try {
      if (await downloadQuotation(body)) forgetQuoteTemplate(); // the template's next serial no. moved on
    } catch (e) { setError((e as Error)?.message || "Network error."); setBusy(false); return; }
    try {
      const row = await saveCustomQuote(id.current, {
        segment, quote_no: keep.quote_no ?? "", kw: keep.kw, total: keep.total,
        custom: { state: keep.state, body, customer: keep.customer },
      });
      if (!id.current) {
        id.current = row.id;
        window.history.replaceState(null, "", `/dashboard/quotation?id=${row.id}`);
      }
      notify.success(`Quotation ${row.quote_no} saved`);
    } catch (e) { setError(`Downloaded, but not saved — ${(e as Error)?.message || "please try again."}`); }
    finally { setBusy(false); }
  }
  return { busy, error, setError, run, segment };
}

function DownloadBar({ busy, error, onClick }: { busy: boolean; error: string | null; onClick: () => void }) {
  return (
    <>
      {error && <p className="text-[13px] text-red-600 mt-4">{error}</p>}
      <div className="mt-6">
        <button onClick={onClick} disabled={busy}
          className="px-5 py-2.5 rounded-xl text-white text-[14px] font-semibold disabled:opacity-60" style={{ background: NAVY }}>
          {busy ? "Generating…" : "Download quotation"}
        </button>
      </div>
    </>
  );
}

// A lead's / bill's size as text ("" = none); whole kW where the form takes whole numbers.
const kwText = (kw: number | null | undefined, whole = false) => (kw ? String(whole ? Math.round(kw) : kw) : "");

function Inner({ saved }: { saved: SavedCustom | null }) {
  const pre = useQuotePrefill();
  const [f, setF] = useState<Form>(() => saved ? { ...EMPTY, ...(saved.state.f as Partial<Form>) } : {
    ...EMPTY, date: fmtDateIST(new Date()),
    ...(pre && { customer_name: pre.name, address: pre.address || "", city: pre.city || "", kw: kwText(pre.kw, true), total: pre.cost ? String(Math.round(pre.cost)) : "" }),
  });
  const merge = useBrandOptions();
  const { busy, error, setError, run } = useQuotationDownload(saved);
  const [pinBusy, setPinBusy] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [dlOpen, setDlOpen] = useState(false);
  const dlRef = useRef<HTMLDivElement>(null);
  const set = (k: keyof Form, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));
  useCloseOnOutsideClick(dlRef, dlOpen, setDlOpen);

  const { formRef, onFormKey } = useKeyNav();

  // Pincode → city + a base address (editable), via the app's pincode lookup.
  async function resolvePincode(pin: string) {
    if (!/^\d{6}$/.test(pin)) return;
    setPinBusy(true);
    try {
      const res = await fetch(`/api/admin/pincode-lookup?pin=${pin}`, { headers: authHeaders() });
      const j = await res.json().catch(() => ({}));
      if (j?.state) {
        const city = String(j.city || j.district || "");
        setF((p) => ({
          ...p,
          city,
          address: p.address || [j.district || j.city, j.state].filter(Boolean).join(", ") + ` - ${pin}`,
        }));
      }
    } catch { /* leave fields for manual entry */ }
    finally { setPinBusy(false); }
  }

  // One-photo auto-fill: OCR an uploaded image → pre-fill the form for review.
  const normType = (t: string) => { const v = (t || "").toLowerCase(); return v.includes("hybrid") ? "Hybrid" : v.includes("off") ? "Off-grid" : (v.includes("on") || v.includes("grid")) ? "On-grid" : ""; };
  async function onOcrFile(file: File) {
    setOcrBusy(true); setError(null);
    try {
      const fd = new FormData(); fd.append("file", file);
      const res = await fetch("/api/epc/quotation/ocr", { method: "POST", headers: authHeaders(), body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j?.ok) { setError(j?.error || "Couldn't read the photo."); return; }
      const x = j.fields || {};
      const kwRead = Math.round(Number(decimal(String(x.kw ?? ""))) || 0); // whole kW
      setF((p) => ({
        ...p,
        customer_name: x.customer_name || p.customer_name,
        pincode: x.pincode || p.pincode,
        address: x.address || p.address,
        kw: kwRead > 0 ? String(kwRead) : p.kw,
        system_type: normType(x.system_type) || p.system_type,
        total: x.total ? decimal(String(x.total)) : p.total,
        make_panel: x.module_brand || p.make_panel,
        make_inverter: x.inverter_brand || p.make_inverter,
        battery: x.battery ? decimal(String(x.battery)) : p.battery,
      }));
      if (x.pincode && /^\d{6}$/.test(String(x.pincode))) void resolvePincode(String(x.pincode));
    } catch (e) { setError((e as Error)?.message || "Network error."); }
    finally { setOcrBusy(false); }
  }

  const hasBattery = f.system_type !== "On-grid";

  const kwNum = Number(f.kw) || 0;
  const totalNum = Number(f.total) || 0;
  const centralNum = f.subsidised ? computeCentralSubsidy(kwNum) : 0;
  const stateNum = f.subsidised ? stateSubsidyFor(kwNum) : 0;
  const finalNum = Math.max(0, totalNum - centralNum - stateNum);

  const mountOptions = useMemo(
    () => merge(f.roof_type ? MOUNTS_BY_ROOF[f.roof_type] || [] : [], BRAND_FIELDS.mount),
    [f.roof_type, merge],
  );

  async function download() {
    if (!f.customer_name.trim()) { setError("Customer name is required."); return; }
    if (kwNum <= 0) { setError("Enter the system size (kW)."); return; }
    await run({
      customer_name: f.customer_name, city: f.city, state: f.address, date: f.date, quote_no: f.quote_no,
      kw: kwNum, system_type: f.system_type, battery: hasBattery && f.battery ? `${f.battery} ${f.battery_unit}` : "",
      total: totalNum, subsidised: f.subsidised,
      make_panel: f.make_panel, make_inverter: f.make_inverter, make_structure: f.make_structure,
      make_acdb: f.make_acdb, make_dcdb: f.make_dcdb, make_cable: f.make_cable,
      make_battery: hasBattery ? f.make_battery : "",
    }, { state: { f }, customer: { name: f.customer_name, mobile: "", address: f.address || f.city }, kw: kwNum, total: totalNum, quote_no: f.quote_no });
  }

  const lbl = "text-[12.5px] font-medium text-text-mid";

  return (
    <div className="min-h-screen bg-bg-soft">
      <BackHeader />

      <div className="max-w-[900px] mx-auto px-5 sm:px-7 py-8" ref={formRef} onKeyDown={onFormKey}>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h1 className="font-display text-[24px] sm:text-[28px] font-bold text-text">Quotation builder</h1>
          <div className="flex items-center gap-2 flex-wrap">
            {/* Blank details form to write on (pen), print, photograph, and auto-fill */}
            <div className="relative" ref={dlRef}>
              <button type="button" onClick={() => setDlOpen((o) => !o)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-[13.5px] font-semibold border border-line bg-white text-text hover:border-navy">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                Download blank form
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
              </button>
              {dlOpen && (
                <div className="absolute right-0 z-30 mt-1 w-40 bg-white border border-line rounded-xl shadow-lg overflow-hidden">
                  <a href="/quotation/quotation-details-form.pdf" download onClick={() => setDlOpen(false)}
                    className="block px-4 py-2.5 text-[13px] text-text hover:bg-[#f0f5fc]">PDF (for print)</a>
                  <a href="/quotation/quotation-details-form.docx" download onClick={() => setDlOpen(false)}
                    className="block px-4 py-2.5 text-[13px] text-text hover:bg-[#f0f5fc] border-t border-line">Word (editable)</a>
                </div>
              )}
            </div>
            {/* One-photo auto-fill */}
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-white text-[13.5px] font-semibold cursor-pointer disabled:opacity-60" style={{ background: NAVY }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>
              {ocrBusy ? "Reading photo…" : "Auto-fill from a photo"}
              <input type="file" accept="image/*" className="hidden" disabled={ocrBusy}
                onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void onOcrFile(fl); e.currentTarget.value = ""; }} />
            </label>
          </div>
        </div>

        {/* Customer */}
        <Section title="Customer">
          <Field l="Customer name" req><input className={input} value={f.customer_name} onChange={(e) => set("customer_name", e.target.value)} placeholder="Full name" /></Field>
          <Field l={`Pincode${f.city ? ` · ${f.city}` : pinBusy ? " · looking up…" : ""}`}>
            <input className={input} inputMode="numeric" value={f.pincode}
              onChange={(e) => { const v = e.target.value.replace(/\D/g, "").slice(0, 6); set("pincode", v); if (v.length === 6) void resolvePincode(v); }}
              placeholder="6-digit pincode" />
          </Field>
          <Field l="Address"><input className={input} value={f.address} onChange={(e) => set("address", e.target.value)} placeholder="Full installation address" /></Field>
          <Field l="Date"><input className={input} value={f.date} onChange={(e) => set("date", e.target.value)} placeholder="DD/MM/YYYY" /></Field>
          <Field l="Quotation no."><input className={input} value={f.quote_no} onChange={(e) => set("quote_no", e.target.value)} placeholder="e.g. GES/26-27/B/18" /></Field>
        </Section>

        {/* System */}
        <Section title="System">
          {/* Whole kW only (subsidies go by 1 / 2 / 3 kW) — a "." or "," is refused. */}
          <Field l="System size (kW)" req><input className={input} inputMode="numeric" value={f.kw} onChange={(e) => { const v = e.target.value; if (!/[.,]/.test(v)) set("kw", v.replace(/\D/g, "")); }} placeholder="e.g. 3" /></Field>
          <Field l="System type">
            <select className={input} value={f.system_type} onChange={(e) => set("system_type", e.target.value)}>
              {SYSTEM_TYPES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          {hasBattery && (
            <Field l="Battery">
              <div className="flex gap-2">
                <input className={input} inputMode="decimal" value={f.battery} onChange={(e) => set("battery", decimal(e.target.value))} placeholder="e.g. 150" />
                <select className={input + " max-w-[100px]"} value={f.battery_unit} onChange={(e) => set("battery_unit", e.target.value)}>
                  {BATTERY_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
            </Field>
          )}
        </Section>

        {/* Pricing + subsidy */}
        <Section title="Pricing & subsidy">
          <Field l="Total price (GST incl.) ₹" req><input className={input} inputMode="numeric" value={f.total} onChange={(e) => set("total", decimal(e.target.value))} placeholder="e.g. 237000" /></Field>
          <Field l="Subsidised plan?"><YesNo value={f.subsidised} onChange={(v) => set("subsidised", v)} /></Field>
          {f.subsidised && (
            <>
              <Field l="Central subsidy ₹ (auto by kW)"><input className={input + " bg-bg-soft"} readOnly value={inr(centralNum)} /></Field>
              <Field l="State subsidy ₹"><input className={input + " bg-bg-soft"} readOnly value={inr(stateNum)} /></Field>
            </>
          )}
          <Field l="Final effective price ₹"><input className={input + " bg-bg-soft font-semibold"} readOnly value={inr(finalNum)} /></Field>
        </Section>

        {/* Bill of material */}
        <Section title="Bill of material">
          <SearchableSelect label="Solar module brand" value={f.make_panel} onChange={(v) => set("make_panel", v)} options={merge(MODULE_BRANDS, BRAND_FIELDS.module)} field={BRAND_FIELDS.module} />
          <SearchableSelect label="Inverter brand" value={f.make_inverter} onChange={(v) => set("make_inverter", v)} options={merge(INVERTER_BRANDS, BRAND_FIELDS.inverter)} field={BRAND_FIELDS.inverter} />
          <div className="flex flex-col gap-1">
            <span className={lbl}>Roof type</span>
            <select className={input} value={f.roof_type} onChange={(e) => { set("roof_type", e.target.value); set("make_structure", ""); }}>
              <option value="">Select roof type…</option>
              {ROOF_TYPES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          {f.roof_type && <SearchableSelect label="Mounting structure" value={f.make_structure} onChange={(v) => set("make_structure", v)} options={mountOptions} field={BRAND_FIELDS.mount} />}
          <SearchableSelect label="ACDB" value={f.make_acdb} onChange={(v) => set("make_acdb", v)} options={merge(ACDB_DCDB_OPTIONS, BRAND_FIELDS.acdb)} field={BRAND_FIELDS.acdb} />
          <SearchableSelect label="DCDB" value={f.make_dcdb} onChange={(v) => set("make_dcdb", v)} options={merge(ACDB_DCDB_OPTIONS, BRAND_FIELDS.dcdb)} field={BRAND_FIELDS.dcdb} />
          <SearchableSelect label="Cables (AC & DC)" value={f.make_cable} onChange={(v) => set("make_cable", v)} options={merge(CABLE_OPTIONS, BRAND_FIELDS.cable)} field={BRAND_FIELDS.cable} />
          {hasBattery && <SearchableSelect label="Battery make" value={f.make_battery} onChange={(v) => set("make_battery", v)} options={merge(BATTERY_OPTIONS, BRAND_FIELDS.battery)} field={BRAND_FIELDS.battery} />}
        </Section>

        <DownloadBar busy={busy} error={error} onClick={() => void download()} />
      </div>
    </div>
  );
}

// Bijlee Solar — their own PDF; only these values change (date is automatic,
// serial no. auto-numbered, every other detail is their standard).
type BijleeFields = {
  customer_name: string; location: string; kw: string; serial: string;
  project_location: string; client_name: string; msedcl_division: string; contracted_demand: string;
  module_brand: string; inverter_brand: string; cable_brand: string;
  rate_per_kw: string; structure_rate_per_kw: string;
};

function BijleeForm({ serialNext, saved }: { serialNext: number | null; saved: SavedCustom | null }) {
  const pre = useQuotePrefill();
  const [f, setF] = useState<BijleeFields>(() => ({
    customer_name: pre?.name ?? "", location: pre?.city || pre?.address || "", kw: kwText(pre?.kw), serial: serialNext ? BIJLEE.serial(serialNext) : "",
    project_location: "", client_name: "", msedcl_division: "", contracted_demand: "",
    module_brand: BIJLEE.module, inverter_brand: BIJLEE.inverter, cable_brand: BIJLEE.cable,
    rate_per_kw: "", structure_rate_per_kw: "",
    ...(saved?.state.f as Partial<BijleeFields>),
  }));
  const merge = useBrandOptions();
  const { formRef, onFormKey } = useKeyNav();
  const { busy, error, setError, run } = useQuotationDownload(saved);
  const set = (k: keyof BijleeFields, v: string) => setF((p) => ({ ...p, [k]: v }));

  async function download() {
    if (!f.customer_name.trim()) { setError("Customer name is required."); return; }
    if (!(Number(f.kw) > 0)) { setError("Enter the system size (kW)."); return; }
    if (!(Number(f.rate_per_kw) > 0)) { setError("Enter the price per kW."); return; }
    const kw = Number(f.kw);
    // Bijlee's total: (rate + structure) per kW, plus GST (lib/quotation-bijlee bijleeFigures).
    const total = kw * ((Number(f.rate_per_kw) || 0) + (Number(f.structure_rate_per_kw) || 0)) * (1 + STANDARD.gst / 100);
    await run({ ...f, kw, contracted_demand: f.contracted_demand || f.kw },
      { state: { f }, customer: { name: f.customer_name, mobile: "", address: f.location }, kw, total, quote_no: f.serial });
  }

  return (
    <div className="min-h-screen bg-bg-soft">
      <BackHeader />
      <div className="max-w-[900px] mx-auto px-5 sm:px-7 py-8" ref={formRef} onKeyDown={onFormKey}>
        <h1 className="font-display text-[24px] sm:text-[28px] font-bold text-text">Quotation builder</h1>

        <Section title="Customer">
          <Field l="Customer name" req><input className={input} value={f.customer_name} onChange={(e) => set("customer_name", e.target.value)} placeholder="Full name" /></Field>
          <Field l="Location"><input className={input} value={f.location} onChange={(e) => set("location", e.target.value)} placeholder="e.g. Koradi Nagpur" /></Field>
          <Field l="System size (kW)" req><input className={input} inputMode="decimal" value={f.kw} onChange={(e) => set("kw", decimal(e.target.value))} placeholder="e.g. 15" /></Field>
          <Field l="Serial no."><input className={input} value={f.serial} onChange={(e) => set("serial", e.target.value)} placeholder={BIJLEE.serial(1)} /></Field>
        </Section>

        <Section title="Site survey">
          <Field l="Project location"><input className={input} value={f.project_location} onChange={(e) => set("project_location", e.target.value)} placeholder="e.g. KORADI" /></Field>
          <Field l="Client name"><input className={input} value={f.client_name} onChange={(e) => set("client_name", e.target.value)} /></Field>
          <Field l="MSEDCL division"><input className={input} value={f.msedcl_division} onChange={(e) => set("msedcl_division", e.target.value)} /></Field>
          <Field l="Contracted demand (kW)"><input className={input} inputMode="decimal" value={f.contracted_demand} onChange={(e) => set("contracted_demand", decimal(e.target.value))} placeholder={f.kw || "e.g. 15"} /></Field>
        </Section>

        <Section title="Products">
          <SearchableSelect label="Solar module brand" value={f.module_brand} onChange={(v) => set("module_brand", v)} options={merge([BIJLEE.module, ...MODULE_BRANDS], BRAND_FIELDS.module)} field={BRAND_FIELDS.module} />
          <SearchableSelect label="Inverter brand" value={f.inverter_brand} onChange={(v) => set("inverter_brand", v)} options={merge([BIJLEE.inverter, ...INVERTER_BRANDS], BRAND_FIELDS.inverter)} field={BRAND_FIELDS.inverter} />
          <SearchableSelect label="Cable brand" value={f.cable_brand} onChange={(v) => set("cable_brand", v)} options={merge(CABLE_OPTIONS, BRAND_FIELDS.cable)} field={BRAND_FIELDS.cable} />
        </Section>

        <Section title="Cost">
          <Field l="Price per kW ₹" req><input className={input} inputMode="numeric" value={f.rate_per_kw} onChange={(e) => set("rate_per_kw", decimal(e.target.value))} placeholder="e.g. 38000" /></Field>
          <Field l="Structure price per kW ₹"><input className={input} inputMode="numeric" value={f.structure_rate_per_kw} onChange={(e) => set("structure_rate_per_kw", decimal(e.target.value))} placeholder="0" /></Field>
        </Section>

        <DownloadBar busy={busy} error={error} onClick={() => void download()} />
      </div>
    </div>
  );
}

// Sarvatra Energy — their offer letter: the customer table, the bill of
// quantities (every cell a dropdown, prefilled as in their sample) and the total
// project cost (printed as supply + GST). Date automatic, quotation no. auto-numbered.
type SarvatraEnergyFields = {
  serial: string; customer_name: string; mobile: string; email: string; application_no: string;
  discom: string; kw: string; category: string; dcr: string; k_number: string; address: string; total: string;
};
// A bill of quantities whose every cell is a dropdown (custom values saved per row and column).
function BoqTable({ title, rows, cells, columns, grid, onPick, extra }: {
  title: string; rows: BoqRow[]; cells: BoqCells; columns: [BoqColumn, string][];
  grid: string; // the sm: grid columns — product + `columns` (+ `extra`)
  onPick: (cell: string, value: string) => void; // cell = `<row>_<column>`
  extra?: { head: string; row: string; cell: ReactNode }; // one more column, filled on one row
}) {
  const merge = useBrandOptions();
  return (
    <div className="bg-white rounded-2xl border border-line p-5 mt-5">
      <div className="text-[13px] font-semibold text-cc-ink mb-3">{title}</div>
      <div className={`hidden sm:grid ${grid} gap-2 mb-1.5 text-[12px] font-medium text-text-muted`}>
        <span>Product</span>{columns.map(([c, head]) => <span key={c}>{head}</span>)}{extra && <span>{extra.head}</span>}
      </div>
      <div className="flex flex-col gap-4 sm:gap-2">
        {rows.map((r) => (
          <div key={r.key} className={`grid ${grid} gap-2 sm:items-center`}>
            <span className="text-[13px] font-medium text-text">{r.product}</span>
            {columns.map(([c, head]) => (
              <SearchableSelect key={c} label="" placeholder={head} value={cells[r.key][c]}
                options={merge([cells[r.key][c], ...r[c]].filter(Boolean), boqField(r.key, c))} field={boqField(r.key, c)}
                onChange={(v) => onPick(`${r.key}_${c}`, v)} />
            ))}
            {extra && (r.key === extra.row ? extra.cell : <span className="hidden sm:block" />)}
          </div>
        ))}
      </div>
    </div>
  );
}

function SarvatraEnergyForm({ serialNext, saved }: { serialNext: number | null; saved: SavedCustom | null }) {
  const pre = useQuotePrefill();
  const [f, setF] = useState<SarvatraEnergyFields>(() => ({
    serial: serialNext ? SARVATRA_ENERGY.serial(serialNext) : "", customer_name: pre?.name ?? "", mobile: pre?.mobile ?? "", email: "", application_no: "",
    discom: pre?.discom ?? "", kw: kwText(pre?.kw), category: SARVATRA_ENERGY.categories[0], dcr: SARVATRA_ENERGY.dcrTypes[0],
    k_number: pre?.k_number ?? "", address: pre?.address || pre?.city || "", total: pre?.cost ? String(Math.round(pre.cost)) : "",
    ...(saved?.state.f as Partial<SarvatraEnergyFields>),
  }));
  const [boq, setBoq] = useState<Record<string, string>>(saved?.state.cells ?? {}); // picked cells, `<row>_<column>`
  const { formRef, onFormKey } = useKeyNav();
  const { busy, error, setError, run } = useQuotationDownload(saved);
  const set = (k: keyof SarvatraEnergyFields, v: string) => setF((p) => ({ ...p, [k]: v }));
  const kw = Number(f.kw) || 0;
  const total = Number(f.total) || 0;
  const cells = sarvatraEnergyBoq(boq, kw);
  const split = sarvatraEnergyTotals(total);

  async function download() {
    if (!f.customer_name.trim()) { setError("Customer name is required."); return; }
    if (!(kw > 0)) { setError("Enter the system size (kW)."); return; }
    if (!(total > 0)) { setError("Enter the total project cost."); return; }
    await run({ ...f, kw, total, boq },
      { state: { f, cells: boq }, customer: { name: f.customer_name, mobile: f.mobile, address: f.address }, kw, total, quote_no: f.serial });
  }

  return (
    <div className="min-h-screen bg-bg-soft">
      <BackHeader />
      <div className="max-w-[900px] mx-auto px-5 sm:px-7 py-8" ref={formRef} onKeyDown={onFormKey}>
        <h1 className="font-display text-[24px] sm:text-[28px] font-bold text-text">Quotation builder</h1>

        <Section title="Customer">
          <Field l="Quotation no."><input className={input} value={f.serial} onChange={(e) => set("serial", e.target.value)} placeholder={SARVATRA_ENERGY.serial(1)} /></Field>
          <Field l="Customer name" req><input className={input} value={f.customer_name} onChange={(e) => set("customer_name", e.target.value)} placeholder="Full name" /></Field>
          <Field l="Mobile"><input className={input} inputMode="numeric" value={f.mobile} onChange={(e) => set("mobile", digits(e.target.value).slice(0, 10))} placeholder="10-digit mobile" /></Field>
          <Field l="Mail ID"><input className={input} type="email" value={f.email} onChange={(e) => set("email", e.target.value.trim())} /></Field>
          <Field l="Application no."><input className={input} value={f.application_no} onChange={(e) => set("application_no", e.target.value)} /></Field>
          <Field l="DISCOM"><input className={input} value={f.discom} onChange={(e) => set("discom", e.target.value)} placeholder="e.g. AEN_OM_BASSI" /></Field>
          <Field l="System size (kW)" req><input className={input} inputMode="decimal" value={f.kw} onChange={(e) => set("kw", decimal(e.target.value))} placeholder="e.g. 5" /></Field>
          <Field l="System">
            <div className="flex gap-2">
              <select className={input} value={f.category} onChange={(e) => set("category", e.target.value)}>
                {SARVATRA_ENERGY.categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select className={input + " max-w-[110px]"} value={f.dcr} onChange={(e) => set("dcr", e.target.value)}>
                {SARVATRA_ENERGY.dcrTypes.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          </Field>
          <Field l="K.No"><input className={input} value={f.k_number} onChange={(e) => set("k_number", e.target.value)} /></Field>
          <Field l="Installation address"><input className={input} value={f.address} onChange={(e) => set("address", e.target.value)} /></Field>
        </Section>

        <BoqTable title="Bill of quantities" rows={SARVATRA_ENERGY_BOQ} cells={cells}
          columns={[["make", "Make"], ["spec", "Specification"], ["qty", "Qty."]]} grid="sm:grid-cols-[1fr_1fr_1.3fr_0.8fr]"
          onPick={(cell, v) => setBoq((p) => ({ ...p, [cell]: v }))} />

        <Section title="Commercial summary">
          <Field l="Total project cost ₹" req><input className={input} inputMode="decimal" value={f.total} onChange={(e) => set("total", decimal(e.target.value))} placeholder="e.g. 238000" /></Field>
          <Field l="Supply, installation & commissioning ₹"><input className={input + " bg-bg-soft"} readOnly value={inr(split.base)} /></Field>
          <Field l={`GST @ ${SARVATRA_ENERGY.gst}% ₹`}><input className={input + " bg-bg-soft"} readOnly value={inr(split.gst)} /></Field>
        </Section>

        <DownloadBar busy={busy} error={error} onClick={() => void download()} />
      </div>
    </div>
  );
}

// RVS Technologies — their solar proposal: the customer (cover + welcome letter),
// the bill of material (every cell a dropdown, prefilled as in their sample) and
// the price; GST, savings, payback and the chart are worked out.
type RvsFields = { customer_name: string; mobile: string; address: string; city: string; kw: string; price: string; subsidy: string; dcr: string };

function RvsForm({ saved }: { saved: SavedCustom | null }) {
  const pre = useQuotePrefill();
  const [f, setF] = useState<RvsFields>(() => ({
    customer_name: pre?.name ?? "", mobile: pre?.mobile ?? "", address: pre?.address ?? "", city: pre?.city ?? "", kw: kwText(pre?.kw), price: "", subsidy: "", dcr: RVS.dcrTypes[0],
    ...(saved?.state.f as Partial<RvsFields>),
  }));
  const [bom, setBom] = useState<Record<string, string>>(saved?.state.cells ?? {}); // picked cells, `<row>_<column>`
  const { formRef, onFormKey } = useKeyNav();
  const { busy, error, setError, run } = useQuotationDownload(saved);
  const set = (k: keyof RvsFields, v: string) => setF((p) => ({ ...p, [k]: v }));
  const kw = Number(f.kw) || 0;
  const price = Number(f.price) || 0;
  const fig = rvsFigures(kw, price, f.subsidy === "" ? null : Number(f.subsidy) || 0, f.dcr);
  const noSubsidy = rvsNoSubsidy(f.dcr);
  const cells = rvsBom(bom, kw);

  async function download() {
    if (!f.customer_name.trim()) { setError("Customer name is required."); return; }
    if (!(kw > 0)) { setError("Enter the system size (kW)."); return; }
    if (!(price > 0)) { setError("Enter the system price."); return; }
    await run({ ...f, kw, price, bom },
      { state: { f, cells: bom }, customer: { name: f.customer_name, mobile: f.mobile, address: [f.address, f.city].filter(Boolean).join(", ") }, kw, total: fig.total });
  }

  return (
    <div className="min-h-screen bg-bg-soft">
      <BackHeader />
      <div className="max-w-[900px] mx-auto px-5 sm:px-7 py-8" ref={formRef} onKeyDown={onFormKey}>
        <h1 className="font-display text-[24px] sm:text-[28px] font-bold text-text">Quotation builder</h1>

        <Section title="Customer">
          <Field l="Customer name" req><input className={input} value={f.customer_name} onChange={(e) => set("customer_name", e.target.value)} placeholder="Full name" /></Field>
          <Field l="Mobile"><input className={input} inputMode="numeric" value={f.mobile} onChange={(e) => set("mobile", digits(e.target.value).slice(0, 10))} placeholder="10-digit mobile" /></Field>
          <Field l="Address"><input className={input} value={f.address} onChange={(e) => set("address", e.target.value)} /></Field>
          <Field l="City & state"><input className={input} value={f.city} onChange={(e) => set("city", e.target.value)} placeholder="e.g. Jaipur Rajasthan" /></Field>
          <Field l="System size (kW)" req><input className={input} inputMode="decimal" value={f.kw} onChange={(e) => set("kw", decimal(e.target.value))} placeholder="e.g. 10" /></Field>
        </Section>

        <BoqTable title="Bill of material" rows={RVS_BOM} cells={cells}
          columns={[["spec", "Item description"], ["qty", "QTY"], ["make", "Make"]]} grid="sm:grid-cols-[0.8fr_2fr_0.5fr_1fr_0.8fr]"
          onPick={(cell, v) => setBom((p) => ({ ...p, [cell]: v }))}
          extra={{ head: "DCR / Non-DCR", row: "rvs_module",
            cell: <SearchableSelect label="" value={f.dcr} options={RVS.dcrTypes} onChange={(v) => set("dcr", v)} /> }} />

        <Section title="Commercial offer">
          <Field l="System price (without GST) ₹" req><input className={input} inputMode="decimal" value={f.price} onChange={(e) => set("price", decimal(e.target.value))} placeholder="e.g. 414000" /></Field>
          <Field l={`Tax GST (${RVS.gst} %) ₹`}><input className={input + " bg-bg-soft"} readOnly value={inr(fig.gst)} /></Field>
          <Field l="Total cost ₹"><input className={input + " bg-bg-soft"} readOnly value={inr(fig.total)} /></Field>
          <Field l="MNRE subsidy ₹">
            {noSubsidy
              ? <input className={input + " bg-bg-soft"} readOnly value={inr(0)} />
              : <input className={input} inputMode="decimal" value={f.subsidy} onChange={(e) => set("subsidy", decimal(e.target.value))} placeholder={inr(rvsFigures(kw, price, null).subsidy)} />}
          </Field>
          <Field l="Effective cost after subsidy ₹"><input className={input + " bg-bg-soft font-semibold"} readOnly value={inr(fig.effective)} /></Field>
        </Section>

        <DownloadBar busy={busy} error={error} onClick={() => void download()} />
      </div>
    </div>
  );
}

// Potaliya Enterprises — their solar proposal: the customer, the bill of material
// (every cell a dropdown, prefilled as in their sample) and the price with GST;
// the subsidies default (central by kW, state ₹17,000), savings and the chart are
// worked out. Date automatic, reference no. auto-numbered.
type PotaliyaFields = { serial: string; customer_name: string; mobile: string; address: string; kw: string; price: string; central_subsidy: string; state_subsidy: string };

function PotaliyaForm({ serialNext, saved }: { serialNext: number | null; saved: SavedCustom | null }) {
  const pre = useQuotePrefill();
  const [f, setF] = useState<PotaliyaFields>(() => ({
    serial: serialNext ? POTALIYA.serial(serialNext) : "", customer_name: pre?.name ?? "", mobile: pre?.mobile ?? "", address: pre?.address || pre?.city || "",
    kw: kwText(pre?.kw), price: pre?.cost ? String(Math.round(pre.cost)) : "", central_subsidy: "", state_subsidy: "", // price = the project cost incl. GST
    ...(saved?.state.f as Partial<PotaliyaFields>),
  }));
  const [bom, setBom] = useState<Record<string, string>>(saved?.state.cells ?? {}); // picked cells, `<row>_<column>`
  const { formRef, onFormKey } = useKeyNav();
  const { busy, error, setError, run } = useQuotationDownload(saved);
  const set = (k: keyof PotaliyaFields, v: string) => setF((p) => ({ ...p, [k]: v }));
  const kw = Number(f.kw) || 0;
  const price = Number(f.price) || 0;
  const auto = potaliyaFigures(kw, price, null, null);
  const cells = potaliyaBom(bom, kw);

  async function download() {
    if (!f.customer_name.trim()) { setError("Customer name is required."); return; }
    if (!(kw > 0)) { setError("Enter the system size (kW)."); return; }
    if (!(price > 0)) { setError("Enter the project cost."); return; }
    await run({ ...f, kw, price, bom },
      { state: { f, cells: bom }, customer: { name: f.customer_name, mobile: f.mobile, address: f.address }, kw, total: price, quote_no: f.serial });
  }

  return (
    <div className="min-h-screen bg-bg-soft">
      <BackHeader />
      <div className="max-w-[900px] mx-auto px-5 sm:px-7 py-8" ref={formRef} onKeyDown={onFormKey}>
        <h1 className="font-display text-[24px] sm:text-[28px] font-bold text-text">Quotation builder</h1>

        <Section title="Customer">
          <Field l="Proposal reference no."><input className={input} value={f.serial} onChange={(e) => set("serial", e.target.value)} placeholder={POTALIYA.serial(1)} /></Field>
          <Field l="Customer name" req><input className={input} value={f.customer_name} onChange={(e) => set("customer_name", e.target.value)} placeholder="Full name" /></Field>
          <Field l="Mobile"><input className={input} inputMode="numeric" value={f.mobile} onChange={(e) => set("mobile", digits(e.target.value).slice(0, 10))} placeholder="10-digit mobile" /></Field>
          <Field l="Address"><input className={input} value={f.address} onChange={(e) => set("address", e.target.value)} placeholder="e.g. Jaipur Division" /></Field>
          <Field l="System size (kW)" req><input className={input} inputMode="decimal" value={f.kw} onChange={(e) => set("kw", decimal(e.target.value))} placeholder="e.g. 10" /></Field>
        </Section>

        <BoqTable title="Bill of material" rows={POTALIYA_BOM} cells={cells}
          columns={[["spec", "Specifications"], ["make", "Make / Brand"], ["qty", "Qty"]]} grid="sm:grid-cols-[1fr_2fr_1fr_0.8fr]"
          onPick={(cell, v) => setBom((p) => ({ ...p, [cell]: v }))} />

        <Section title="Domestic offer">
          <Field l="Project cost (including GST) ₹" req><input className={input} inputMode="decimal" value={f.price} onChange={(e) => set("price", decimal(e.target.value))} placeholder="e.g. 480000" /></Field>
          <Field l="Central subsidy ₹"><input className={input} inputMode="decimal" value={f.central_subsidy} onChange={(e) => set("central_subsidy", decimal(e.target.value))} placeholder={inr(auto.central)} /></Field>
          <Field l="State subsidy ₹"><input className={input} inputMode="decimal" value={f.state_subsidy} onChange={(e) => set("state_subsidy", decimal(e.target.value))} placeholder={inr(auto.state)} /></Field>
        </Section>

        <DownloadBar busy={busy} error={error} onClick={() => void download()} />
      </div>
    </div>
  );
}

// Banshigovind Energy & Infra — their quotation: the customer, the system type, the
// size, the plant cost and the subsidy (blank = not applicable, as in their sample),
// and the material lines prefilled with their sample's text (the size follows the kW).
// The date is automatic; the segment is the Quotations tab it was started from.
type BanshigovindFields = { customer_name: string; mobile: string; system_type: string; kw: string; price: string; subsidy: string };

function BanshigovindForm({ saved }: { saved: SavedCustom | null }) {
  const pre = useQuotePrefill();
  const [f, setF] = useState<BanshigovindFields>(() => ({
    customer_name: pre?.name ?? "", mobile: pre?.mobile ?? "", system_type: BANSHIGOVIND.systemTypes[0],
    kw: kwText(pre?.kw), price: pre?.cost ? String(Math.round(pre.cost)) : "", subsidy: "",
    ...(saved?.state.f as Partial<BanshigovindFields>),
  }));
  const [material, setMaterial] = useState<Record<string, string>>(saved?.state.cells ?? {}); // lines typed over
  const { formRef, onFormKey } = useKeyNav();
  const { busy, error, setError, run, segment } = useQuotationDownload(saved);
  const set = (k: keyof BanshigovindFields, v: string) => setF((p) => ({ ...p, [k]: v }));
  const kw = Number(f.kw) || 0;
  const price = Number(f.price) || 0;
  const subsidy = Number(f.subsidy) || 0;

  async function download() {
    if (!f.customer_name.trim()) { setError("Customer name is required."); return; }
    if (!(kw > 0)) { setError("Enter the system size (kW)."); return; }
    if (!(price > 0)) { setError("Enter the plant cost."); return; }
    await run({ ...f, segment, kw, price, subsidy, material },
      { state: { f, cells: material }, customer: { name: f.customer_name, mobile: f.mobile, address: "" }, kw, total: price });
  }

  return (
    <div className="min-h-screen bg-bg-soft">
      <BackHeader />
      <div className="max-w-[900px] mx-auto px-5 sm:px-7 py-8" ref={formRef} onKeyDown={onFormKey}>
        <h1 className="font-display text-[24px] sm:text-[28px] font-bold text-text">Quotation builder</h1>

        <Section title="Customer">
          <Field l="Customer name" req><input className={input} value={f.customer_name} onChange={(e) => set("customer_name", e.target.value)} placeholder="Full name" /></Field>
          <Field l="Mobile"><input className={input} inputMode="numeric" value={f.mobile} onChange={(e) => set("mobile", digits(e.target.value).slice(0, 10))} placeholder="10-digit mobile" /></Field>
          <Field l="System type">
            <select className={input} value={f.system_type} onChange={(e) => set("system_type", e.target.value)}>
              {BANSHIGOVIND.systemTypes.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>
          <Field l="System size (kW)" req><input className={input} inputMode="decimal" value={f.kw} onChange={(e) => set("kw", decimal(e.target.value))} placeholder="e.g. 10" /></Field>
        </Section>

        <Section title="Price">
          <Field l="Rooftop solar power plant cost ₹" req><input className={input} inputMode="decimal" value={f.price} onChange={(e) => set("price", decimal(e.target.value))} placeholder="e.g. 420000" /></Field>
          <Field l="Subsidy under DBT scheme ₹"><input className={input} inputMode="decimal" value={f.subsidy} onChange={(e) => set("subsidy", decimal(e.target.value))} placeholder="Not applicable" /></Field>
          <Field l="Effective solar project cost ₹"><input className={input + " bg-bg-soft font-semibold"} readOnly value={inr(Math.max(0, price - subsidy))} /></Field>
        </Section>

        <Section title="Material">
          {BANSHIGOVIND_MATERIAL.map((r) => (
            <Field key={r.key} l={r.label}>
              <input className={input} value={banshigovindLine(r.key, kw, material)} onChange={(e) => setMaterial((p) => ({ ...p, [r.key]: e.target.value }))} />
            </Field>
          ))}
        </Section>

        <DownloadBar busy={busy} error={error} onClick={() => void download()} />
      </div>
    </div>
  );
}
