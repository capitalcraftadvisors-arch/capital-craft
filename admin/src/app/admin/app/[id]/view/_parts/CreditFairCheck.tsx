"use client";

// Loan View · the "Credit Fair details" card (Submitted tab, after Checks):
// what Credit Fair needs that this loan doesn't have yet (lib/creditfair-map),
// grouped Applicant / Co-applicant / Loan / Bank, each filled in place through
// update-fields. Edit lists every detail the loan needs, filled ones too, so the
// team corrects one the chat took (an EPC-made loan is edited in the classic form,
// which doesn't hold these; pointers 23/12/2026). It works from the loan the page
// already holds (no read); a save patches that loan in place with what the route wrote.

import { useState } from "react";
import EditableField from "@/components/EditableField";
import { FillCount, HAction, I, Section, StepBlock } from "@/components/view/ViewKit";
import { authHeaders } from "@/lib/auth";
import { cfClearCols } from "@/lib/creditfair-fields";
import { CF_CHECK_FIELDS, cfMissing, cfReady, type CfCheckField, type CfWho } from "@/lib/creditfair-map";
import { cfGenderProblems } from "@/lib/creditfair-requests";
import { PINCODE_RE } from "@/lib/validators";
import { sendLoanJson } from "@/app/admin/app/intake/_parts/requests";
import type { Loan } from "./loan-docs";

const GROUPS: { who: CfWho; title: string }[] = [
  { who: "applicant", title: "Applicant" },
  { who: "coapp", title: "Co-applicant" },
  { who: "loan", title: "Loan" },
  { who: "bank", title: "Bank" },
];

// The state / district / city of a PIN, as the chat fills them with it (never blocks the save).
async function pinPlace(pin: string): Promise<Record<string, string>> {
  try {
    const res = await fetch(`/api/admin/pincode-lookup?pin=${pin}`, { headers: authHeaders() });
    const j = await res.json().catch(() => ({}));
    return j?.ok ? { install_state: j.state || "", install_district: j.district || "", install_city: j.city || "" } : {};
  } catch { return {}; }
}

export default function CreditFairCheck({ loan, canEdit, onPatched }: {
  loan: Loan; canEdit: boolean; onPatched: (patch: Record<string, unknown>) => void;
}) {
  const [editAll, setEditAll] = useState(false);
  const missing = cfMissing(loan);
  const { have, total } = cfReady(loan);
  const blocked = cfGenderProblems(loan);
  const shown = editAll ? CF_CHECK_FIELDS.filter((f) => f.needed(loan) && f.column && f.input) : missing;

  // One detail saved, with the details it makes not apply cleared in the same save
  // (lib/creditfair-fields cfClearCols). The loan takes what the route wrote, so the
  // card updates at once.
  async function save(column: string, value: string) {
    const cleared = cfClearCols({ [column]: value });
    const body: Record<string, unknown> = { [column]: value, ...Object.fromEntries(cleared.map((k) => [k, ""])) };
    if (column === "install_pincode" && PINCODE_RE.test(value)) Object.assign(body, await pinPlace(value));
    const r = await sendLoanJson(loan.id, "update-fields", body, "Couldn't save the change.", "PATCH");
    if (!r.ok) throw new Error(r.error);
    onPatched({ ...body, ...Object.fromEntries(cleared.map((k) => [k, null])), ...(r.data?.values ?? {}) });
  }

  const row = (f: CfCheckField) => {
    const column = f.column, input = f.input;
    if (!canEdit || !column || !input) {
      return (
        <div key={f.key} className="text-[13px] py-1.5">
          <dt className="text-text-muted">{f.label}</dt>
        </div>
      );
    }
    const options = input.kind === "choice" ? input.options : undefined;
    const value = loan[column] == null ? "" : String(loan[column]);
    return (
      <EditableField key={f.key} label={f.label} value={value}
        type={input.kind === "number" ? "number" : "text"} options={options}
        placeholder={input.kind === "text" ? input.placeholder : undefined}
        display={options ? (v) => options.find((o) => o.value === v)?.label ?? (v || "") : undefined}
        validate={(v) => (v ? null : options ? "Pick one." : "Enter a value.")}
        onSave={(v) => save(column, v)} />
    );
  };

  return (
    <Section card icon={I.send} title="Credit Fair details" summary={<FillCount have={have} total={total} />}
      right={canEdit ? <HAction variant="outline" icon={editAll ? I.check : I.edit} onClick={() => setEditAll((v) => !v)}>{editAll ? "Done" : "Edit"}</HAction> : undefined}>
      {blocked.length > 0 && <p className="text-[14px] font-medium text-red-700 mb-3">{blocked.join(" · ")}</p>}
      {shown.length === 0 ? (
        blocked.length ? null : <p className="text-[14px] font-medium text-cc-green">Ready for Credit Fair</p>
      ) : (
        <div className="space-y-4">
          {GROUPS.map((g) => {
            const items = shown.filter((f) => f.who === g.who);
            return items.length ? (
              <StepBlock key={g.who} title={g.title}>
                <dl>{items.map(row)}</dl>
              </StepBlock>
            ) : null;
          })}
        </div>
      )}
    </Section>
  );
}
