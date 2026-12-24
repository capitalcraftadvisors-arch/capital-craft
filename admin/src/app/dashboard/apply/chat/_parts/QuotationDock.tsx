"use client";

// Loan chat · the quotation step: upload the quotation / proforma, check the
// project size, cost and panel / inverter brand read from it. readQuotation() is
// also the table's Replace.

import { useState } from "react";
import { authHeaders } from "@/lib/auth";
import { amountInput } from "@/lib/money";
import { errText } from "@/lib/errors";
import { BRAND_FIELDS, brandValue } from "@/lib/creditfair-fields";
import { PARTNER_THEME as THEME } from "@/components/chat/theme";
import type { Form } from "@/components/chat/types";
import { ContinueRow, FieldRows } from "@/components/chat/DocSlotTable";
import { sizeUnitLabel, UNIT_FIELDS } from "./doc-rows";

// kW / MW beside the project size: the unit read from the quotation, which the
// EPC can switch, so a typed size is saved in the right unit (15/12/2026).
export function SizeUnitToggle({ form, onPatch }: { form: Form; onPatch: (p: Form) => void }) {
  const unit = sizeUnitLabel(form);
  return (
    <div className="flex items-center justify-between gap-3 text-[12.5px] min-h-[22px]">
      <span className="text-text-muted shrink-0">Unit</span>
      <span className="flex gap-1">
        {(["kW", "MW"] as const).map((u) => (
          <button key={u} type="button" aria-pressed={unit === u} onClick={() => onPatch({ project_size_unit: u.toLowerCase() })}
            className={["px-2.5 py-0.5 rounded-md text-[11.5px] font-semibold border", unit === u ? "bg-navy text-white border-navy" : "bg-white border-line text-text-mid hover:border-navy"].join(" ")}>{u}</button>
        ))}
      </span>
    </div>
  );
}

// Reads a quotation / proforma (extract-loan-docs, proforma side): its stored
// path + the project size and total cost, and the panel and inverter brand this
// file names (the brand questions follow). A file naming no brand keeps the one
// on file: a later quotation never clears a brand.
export async function readQuotation(appId: string, file: File): Promise<Form> {
  const fd = new FormData();
  fd.append("proforma", file);
  const res = await fetch(`/api/admin/loan-app/${appId}/extract-loan-docs`, { method: "POST", headers: authHeaders(), body: fd });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j?.ok) throw new Error(j?.error || "Couldn't read the quotation.");
  const p = j.proforma?.fields ?? {}; const path = j.proforma?.storage_path ?? "";
  const brands: Form = {};
  for (const b of BRAND_FIELDS) { const v = brandValue(p[b]); if (v) brands[b] = v; }
  return {
    proforma_invoice_path: path,
    ...(p.total_project_cost != null ? { total_project_cost: String(p.total_project_cost) } : {}),
    ...(p.project_size != null ? { project_size: String(p.project_size) } : {}),
    ...(p.project_size_unit ? { project_size_unit: String(p.project_size_unit) } : {}),
    ...brands,
  };
}

// ── Quotation ──────────────────────────────────────────────────────────────
export default function QuotationDock({ appId, form, onPatch, onDone }: { appId: string; form: Form; onPatch: (p: Form) => void; onDone: () => void }) {
  const [status, setStatus] = useState<"idle" | "reading" | "done" | "error">(form.proforma_invoice_path ? "done" : "idle");
  const [err, setErr] = useState<string | null>(null);

  async function read(file: File) {
    if (!(file.type.startsWith("image/") || file.type.includes("pdf"))) return;
    setStatus("reading"); setErr(null);
    try {
      onPatch(await readQuotation(appId, file));
      setStatus("done");
    } catch (e) {
      setStatus("error"); setErr(errText(e, "Couldn't read the quotation."));
    }
  }

  const canContinue = (Number(form.project_size) || 0) > 0 && (Number(form.total_project_cost) || 0) > 0;

  return (
    <div className="flex flex-col gap-2.5">
      <label onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) void read(f); }}
        className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-navy bg-navy-soft px-4 py-3 cursor-pointer text-[13px] font-semibold text-navy hover:bg-navy-wash">
        {status === "reading" ? <><span className="w-3.5 h-3.5 rounded-full border-2 border-navy/30 border-t-navy animate-spin" /> Reading…</> : <>＋ {status === "done" ? "Re-upload quotation" : "Upload quotation / proforma"}</>}
        <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.currentTarget.value = ""; }} />
      </label>
      {err && <div className="text-[11.5px] text-red-600">{err}</div>}
      <div className="rounded-xl border border-line bg-white p-3 flex flex-col gap-1.5">
        <FieldRows
          theme={THEME}
          fields={UNIT_FIELDS.quotation!(form).map((x) => { const value = form[x.field] || ""; return { ...x, value, ok: !!value }; })}
          onEdit={(field, value) => onPatch({ [field]: BRAND_FIELDS.has(field) ? brandValue(value) : amountInput(value) })}
        />
        <SizeUnitToggle form={form} onPatch={onPatch} />
      </div>
      <ContinueRow theme={THEME} label="Continue →" onClick={onDone} disabled={!canContinue} hint="Add the project size and cost to continue." />
    </div>
  );
}
