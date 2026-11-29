"use client";

// Add a Capital Craft team login — name, login mobile, email, role and who
// they report to (lib/stakeholders createTeamMember). The caller then sends
// the password (SetPasswordModal).

import { useState } from "react";
import Modal, { OVERLAY } from "@/components/ui/Modal";
import { FieldInput } from "@/components/StakeholderDetails";
import { createTeamMember, REPORTS_TO, roleLabel, TEAM_ROLES, type TeamMember, type TeamRole } from "@/lib/stakeholders";
import { EMAIL_RE, MOBILE_RE } from "@/lib/validators";

export default function AddTeamMemberModal({ team, onClose, onAdded }: {
  team: TeamMember[];
  onClose: () => void;
  onAdded: (m: TeamMember) => void;
}) {
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<TeamRole>("OPERATIONS_USER");
  const [parentId, setParentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heads = team.filter((t) => t.role === REPORTS_TO[role]);
  const parent = heads.find((h) => h.id === parentId) ?? heads[0] ?? null;

  async function save() {
    if (busy) return;
    if (!name.trim()) { setError("Enter the name."); return; }
    if (!MOBILE_RE.test(mobile)) { setError("Enter a 10-digit mobile number."); return; }
    if (!EMAIL_RE.test(email.trim())) { setError("Enter a valid email."); return; }
    setBusy(true); setError(null);
    const r = await createTeamMember({ name, mobile, email, role, parentId: parent?.id ?? null });
    setBusy(false);
    if (r.error || !r.member) { setError(r.error || "Couldn't add."); return; }
    onAdded(r.member);
  }

  return (
    <Modal onClose={onClose} busy={busy} overlayClassName={OVERLAY.grid} className="w-full max-w-md bg-white rounded-xl shadow-lg p-6 space-y-3" aria-label="Add person">
      <h3 className="text-[17px] font-semibold text-cc-ink">Add person</h3>
      <FieldInput f={{ key: "name", label: "Name" }} value={name} onChange={setName} />
      <FieldInput f={{ key: "mobile", label: "Login mobile", type: "tel" }} value={mobile} onChange={(v) => setMobile(v.replace(/\D/g, "").slice(0, 10))} />
      <FieldInput f={{ key: "email", label: "Email", type: "email" }} value={email} onChange={setEmail} />
      <Choice label="Role" options={TEAM_ROLES.map((r) => [r, roleLabel(r)])} value={role} onPick={(r) => { setRole(r); setParentId(null); }} />
      {heads.length > 0 && (
        <Choice label="Reports to" options={heads.map((h) => [h.id, h.contact_name || "—"])} value={parent?.id ?? null} onPick={setParentId} />
      )}
      {error && <p className="text-[12px] text-red-600">{error}</p>}
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" onClick={onClose} disabled={busy} className="px-4 py-2 rounded-[8px] border border-line text-[13px] text-text-mid hover:bg-bg-soft disabled:opacity-60">Cancel</button>
        <button type="button" onClick={() => void save()} disabled={busy}
          className="px-4 py-2 rounded-[8px] bg-cc-green text-white text-[13px] font-semibold hover:bg-cc-green-hover disabled:opacity-60">
          {busy ? "Adding…" : "Add person"}
        </button>
      </div>
    </Modal>
  );
}

// One-pick buttons (no dropdown), styled like the Stakeholders tabs.
function Choice<T extends string>({ label, options, value, onPick }: {
  label: string;
  options: [T, string][];
  value: T | null;
  onPick: (v: T) => void;
}) {
  return (
    <div>
      <span className="block mb-1 text-[12.5px] text-cc-muted">{label}</span>
      <div role="group" aria-label={label} className="inline-flex flex-wrap gap-1 p-1 rounded-[10px] bg-white border border-line">
        {options.map(([v, l]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onPick(v)}
            className={["px-3 py-1.5 rounded-[8px] text-[13px] font-semibold", value === v ? "bg-cc-green text-white" : "text-text-mid hover:bg-bg-tint"].join(" ")}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}
