"use client";

// Shared multi-select edit table for a loan application. Rows are grouped
// (Documents · Co-applicant · Applicant details · Quotation & loan); each shows
// the current value, and documents on file get a View button. Controlled via
// `value` / `onChange` (the ticked picker keys).
//
// Used in two places with the SAME table:
//   • EPC edit chatbot — the partner ticks what to change.
//   • Admin "Message to EPC" window — Capital Craft ticks which rows to OPEN for
//     the EPC to edit (the grant). Keys match lib/loan-form + the submit route.

import { openLoanDoc } from "@/lib/storage";
import { CATEGORY_LABEL, type LoanForm, type LoanDocRow } from "@/lib/loan-form";
import { DOC_CATEGORY } from "@/lib/loan-doc-checklist";
import { BANK_DOC_LABEL, SYSTEM_LABEL, PLANT_USE_LABEL, EMPLOYMENT_LABEL } from "@/lib/loan-labels";
import { COMPLETION_DOCS, COMPLETION_OTHER } from "@/lib/disbursement";
import { ADDRESS_STATUS_LABEL, MARITAL_LABEL, toBool } from "@/lib/creditfair-fields";
import { fmtRupees } from "@/lib/money";

export type EditItem = { key: string; label: string; doc?: boolean; on?: boolean; path?: string | null; rowId?: string; value?: string };

// The grouped rows for an application, shared so callers can reason about which
// keys exist (e.g. select-all in the admin window). `tranche2` (admin window,
// 1st disbursement in, 2nd not yet) adds the 2nd-tranche documents — ticking one
// reopens it for the EPC after its Send (tranche2_allow, 0138).
export function editGroups(form: LoanForm, docRows: LoanDocRow[], opts: { tranche2?: boolean } = {}): { title: string; items: EditItem[] }[] {
  const has = (k: string) => !!(form[k] && String(form[k]).trim());
  const panRow = docRows.find((d) => d.category === "borrower_pan");
  const hasCoapp = has("coapp_aadhaar_front_path") || has("coapp_pan_path") || has("coapp_pan") || has("coapp_aadhaar_number") || has("coapp_mobile");
  // A document is on file as its *_path column OR a user_application_docs row
  // (same rule as lib/loan-doc-checklist) — View opens whichever exists.
  const doc = (key: string, label: string, col: string, cat: string): EditItem => {
    const r = docRows.find((d) => d.category === cat);
    return { key, label, doc: true, on: has(col) || !!r, path: form[col] || undefined, rowId: r?.id };
  };
  // Any-number uploads (EPC chatbot): how many are on file. The first bill is
  // its own row above, so extra bills leave it out.
  const many = (key: string, label: string, cat: string): EditItem => {
    const n = docRows.filter((d) => d.category === cat && !(cat === "electricity_bill" && d.storage_path === form.ebill_path)).length;
    return { key, label, value: n ? `${n} on file` : "—" };
  };
  const commercial = form.plant_use_type === "commercial";
  // The Credit Fair details as answered: "Yes" / "No · <number>", the labels, "Salaried · ₹50,000".
  const label = (m: Record<string, string>, v?: string) => (v ? m[v] || v : "");
  const linked = toBool(form.mobile_aadhaar_linked);
  const aadhaarMobile = linked === true ? "Yes" : linked === false ? ["No", form.aadhaar_linked_mobile].filter(Boolean).join(" · ") : "";
  const work = [label(EMPLOYMENT_LABEL, form.employment_type), form.monthly_income ? fmtRupees(Number(form.monthly_income)) : ""].filter(Boolean).join(" · ");
  return [
    { title: "Documents", items: [
      // Front and back separately — each can be viewed and opened on its own.
      { key: "aadhaar_front", label: "Aadhaar — front", doc: true, on: has("aadhaar_front_path"), path: form.aadhaar_front_path },
      { key: "aadhaar_back", label: "Aadhaar — back", doc: true, on: has("aadhaar_back_path"), path: form.aadhaar_back_path },
      { key: "pan", label: "PAN card", doc: true, on: has("borrower_pan") || !!panRow, rowId: panRow?.id, path: panRow?.storage_path ?? undefined },
      doc("ebill", "Electricity bill", "ebill_path", DOC_CATEGORY.ebill),
      doc("rooftop", "Rooftop photo", "rooftop_photo_path", DOC_CATEGORY.rooftop),
      doc("selfie", "Applicant photo", "customer_photo_path", DOC_CATEGORY.photo),
      doc("bank", BANK_DOC_LABEL, "bank_statement_path", DOC_CATEGORY.bank),
      ...(commercial ? [
        many("extra_bills", "More electricity bills", "electricity_bill"),
        many("extra_rooftops", "More rooftop photos (geo-tagged)", "rooftop_photo_extra"),
      ] : []),
      many("other_docs", "Other documents", "other"),
    ] },
    ...(hasCoapp ? [{ title: "Co-applicant", items: [
      { key: "coapp_aadhaar_front", label: "Co-applicant Aadhaar — front", doc: true, on: has("coapp_aadhaar_front_path"), path: form.coapp_aadhaar_front_path },
      { key: "coapp_aadhaar_back", label: "Co-applicant Aadhaar — back", doc: true, on: has("coapp_aadhaar_back_path"), path: form.coapp_aadhaar_back_path },
      { key: "coapp_pan", label: "Co-applicant PAN", doc: true, on: has("coapp_pan_path") || has("coapp_pan"), path: form.coapp_pan_path },
      { key: "coapp_mobile", label: "Co-applicant mobile", value: form.coapp_mobile || "—" },
      { key: "coapp_email", label: "Co-applicant email", value: form.coapp_email || "—" },
    ] }] : []),
    { title: "Applicant details", items: [
      { key: "borrower_email", label: "Email", value: form.borrower_email || "—" },
      { key: "aadhaar_mobile", label: "Aadhaar-linked mobile", value: aadhaarMobile || "—" },
      { key: "marital_status", label: "Marital status", value: label(MARITAL_LABEL, form.marital_status) || "—" },
      { key: "work", label: "Work & monthly income", value: work || "—" },
      { key: "home", label: "House status", value: label(ADDRESS_STATUS_LABEL, form.install_address_status) || "—" },
      { key: "install_pincode", label: "Installation pincode", value: form.install_pincode || "—" },
      { key: "system_type", label: "System type", value: SYSTEM_LABEL[form.system_type] || "—" },
      { key: "plant_use_type", label: "Property use", value: PLANT_USE_LABEL[form.plant_use_type] || "—" },
      { key: "connection_category", label: "Category", value: CATEGORY_LABEL[form.connection_category] || "—" },
    ] },
    { title: "Quotation & loan", items: [
      doc("quotation", "Quotation document", "proforma_invoice_path", DOC_CATEGORY.quotation),
      { key: "brands", label: "Panel & inverter brand", value: [form.panel_brand, form.inverter_brand].filter(Boolean).join(" · ") || "—" },
      { key: "loan_amount", label: "Loan amount", value: form.loan_amount_required ? `₹${Number(form.loan_amount_required).toLocaleString("en-IN")}` : "—" },
      { key: "loan_config", label: "Loan configuration", value: form.selected_tenure_years ? `${form.selected_tenure_years} yr tenure` : "—" },
    ] },
    ...(opts.tranche2 ? [{ title: "2nd tranche documents", items: [
      ...COMPLETION_DOCS.map((d): EditItem => {
        const r = docRows.find((x) => x.category === d.category);
        return { key: d.category, label: d.label, doc: true, on: !!r, rowId: r?.id, path: r?.storage_path ?? undefined };
      }),
      many(COMPLETION_OTHER.category, COMPLETION_OTHER.label, COMPLETION_OTHER.category),
    ] }] : []),
  ];
}

export default function EditTable({ appId, form, docRows, value, onChange, accent = "#1e3a8a", tranche2 }: {
  appId: string;
  form: LoanForm;
  docRows: LoanDocRow[];
  value: string[];
  onChange: (keys: string[]) => void;
  accent?: string;
  /** Admin window: add the 2nd-tranche documents (see editGroups). */
  tranche2?: boolean;
}) {
  const sel = new Set(value);
  const toggle = (k: string) => { const n = new Set(sel); n.has(k) ? n.delete(k) : n.add(k); onChange([...n]); };
  const groups = editGroups(form, docRows, { tranche2 });
  return (
    <div className="rounded-xl border border-line bg-white overflow-hidden">
      {groups.map((g) => (
        <div key={g.title}>
          <div className="px-3 py-2 bg-navy-wash border-y border-[#dbe4f6] text-[11px] font-semibold text-navy-ink">{g.title}</div>
          {g.items.map((it) => {
            const checked = sel.has(it.key);
            return (
              <div key={it.key} onClick={() => toggle(it.key)} className="flex items-center gap-2.5 px-3 py-2 border-b border-line/70 last:border-b-0 cursor-pointer hover:bg-navy-mist">
                <input type="checkbox" checked={checked} onChange={() => toggle(it.key)} onClick={(e) => e.stopPropagation()} className="w-4 h-4 cursor-pointer shrink-0" style={{ accentColor: accent }} aria-label={it.label} />
                <span className="flex-1 text-[12.5px] text-text leading-snug">{it.label}</span>
                {it.doc ? (
                  it.on ? (
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] font-semibold text-cc-green">On file</span>
                      <button type="button" onClick={(e) => { e.stopPropagation(); void openLoanDoc(appId, { path: it.path, rowId: it.rowId }); }} className="text-[11px] font-semibold hover:underline" style={{ color: accent }}>View</button>
                    </span>
                  ) : <span className="text-[11px] font-semibold text-amber-600 shrink-0">Missing</span>
                ) : (
                  <span className="text-[11.5px] text-text-muted text-right max-w-[46%] truncate shrink-0">{it.value}</span>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
