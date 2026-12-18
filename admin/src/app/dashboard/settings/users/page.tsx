"use client";

// Team Members — the company's logins (Zoho-style). The owner (the KYC contact)
// is always there as the CEO. The owner or a CEO adds anyone (CEOs and Managers
// too); a Manager adds Sales, Viewers and Site staff. Each person gets a role, the
// features they use (ticks, Select all) and whose work they see — everyone's or
// only their own (CEOs: everything; Site staff: the projects given to them).
// Passwords are reset and logins switched off here. A new password is shown once
// (copy it, or send it by email / WhatsApp) and must be changed at the first
// login; only the CC main admin can read it back (Stakeholders → EPCs, 0142).

import { useEffect, useState } from "react";
import { Card, Row } from "@/components/partner/SettingsKit";
import { NAVY } from "@/components/partner/PartnerShell";
import { input, Toggle } from "@/components/quotation/form-kit";
import NewPasswordBox from "@/components/NewPasswordBox";
import { getBusiness } from "@/lib/auth";
import { fetchKyc } from "@/lib/org-settings";
import { ALL_MODULES, EPC_MODULES, SEES_ALL_DEFAULT, hasModule, isCeo, roleLabel, seesAll, staffRoles, type EpcModule, type StaffRole } from "@/lib/epc-roles";
import { addMember, emailMemberPassword, fetchMembers, removeMember, setMemberPassword, updateMember, type MemberRow } from "@/lib/members";
import { generateStrongPassword } from "@/lib/password-gen";
import { loginShareText } from "@/lib/passwords";
import { fmtDateTime } from "@/lib/dates";
import { MOBILE_RE } from "@/lib/validators";
import { askConfirm } from "@/lib/confirm";
import { notify } from "@/lib/notify";
import { PLAN_LOCKED_MSG, planOf, staffLimit } from "@/lib/subscription";
import LockedAction from "@/components/partner/LockedAction";
import { showPlanLock } from "@/components/partner/PlanLock";

type Draft = { id: string | null; name: string; mobile: string; email: string; role: StaffRole; modules: EpcModule[]; seesAll: boolean; password: string };
const blank = (): Draft => ({ id: null, name: "", mobile: "", email: "", role: "SALES", modules: ALL_MODULES, seesAll: SEES_ALL_DEFAULT.SALES, password: generateStrongPassword(10) });
const editDraft = (m: MemberRow): Draft => ({
  id: m.id, name: m.name, mobile: m.mobile, email: m.email ?? "", role: m.member_role,
  modules: ALL_MODULES.filter((k) => m.modules.includes(k)), seesAll: !!m.sees_all, password: "",
});

// The table: CEOs have every feature and see everyone's work; Site staff only their projects.
const featuresText = (role: StaffRole, modules: EpcModule[]) =>
  role === "SITE" ? "Projects"
    : role === "CEO" || ALL_MODULES.every((k) => modules.includes(k)) ? "All"
      : EPC_MODULES.filter((x) => modules.includes(x.key)).map((x) => x.label).join(", ");
const whoseText = (m: MemberRow) => (m.member_role === "CEO" || (m.member_role !== "SITE" && m.sees_all) ? "Everyone" : "Own");

export default function UsersSettings() {
  const me = getBusiness();
  const [rows, setRows] = useState<MemberRow[] | null>(null);
  const [owner, setOwner] = useState<{ name: string; mobile: string; email: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [shown, setShown] = useState<{ id: string; name: string; mobile: string; email: string | null; password: string } | null>(null); // a new password, once
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchMembers().then(setRows, () => setFailed(true));
    fetchKyc().then((k) => setOwner({ name: k.contact_name || "", mobile: k.contact_mobile || "", email: k.contact_email || "" }), () => {});
  }, []);

  if (failed) return <p className="text-[13px] text-red-600">Couldn&apos;t load the users. Please refresh.</p>;
  if (!rows) return <p className="text-[13px] text-text-muted">Loading…</p>;

  // The owner / a CEO gives any role and manages everyone; a Manager only Sales, Viewers and Site staff.
  // Nobody changes their own access.
  const roles = staffRoles(me);
  const canTouch = (m: MemberRow) => roles.includes(m.member_role) && m.id !== me?.member?.id;
  // A Manager gives only the features they have, and everyone's work only if they see it
  // (what the person already has stays) — the database holds the same rule (0162).
  const saved = draft?.id ? rows.find((m) => m.id === draft.id && m.member_role !== "SITE") : undefined;
  const giveable = isCeo(me) ? ALL_MODULES : ALL_MODULES.filter((k) => hasModule(me, k) || !!saved?.modules.includes(k));
  const giveAll = isCeo(me) || seesAll(me) || !!saved?.sees_all;

  async function save() {
    if (!draft) return;
    const ceo = draft.role === "CEO", site = draft.role === "SITE";
    if (!draft.name.trim()) { setError("Enter the name."); return; }
    if (!MOBILE_RE.test(draft.mobile)) { setError("Enter a 10-digit mobile number."); return; }
    if (!ceo && !site && !giveable.some((k) => draft.modules.includes(k))) { setError("Choose at least one feature."); return; }
    setBusy(true); setError(null);
    try {
      const fields = {
        name: draft.name.trim(), mobile: draft.mobile, email: draft.email.trim() || null, member_role: draft.role,
        modules: ceo ? ALL_MODULES : giveable.filter((k) => draft.modules.includes(k)),
        sees_all: ceo || (!site && giveAll && draft.seesAll),
      };
      if (draft.id) {
        const saved = await updateMember(draft.id, fields);
        setRows((r) => r!.map((x) => (x.id === saved.id ? saved : x)));
        notify.success(`${saved.name} saved`);
      } else {
        const saved = await addMember(me!.id, fields);
        await setMemberPassword(saved.id, draft.password);
        setRows((r) => [...r!, saved]);
        setShown({ id: saved.id, name: saved.name, mobile: saved.mobile, email: saved.email, password: draft.password });
        notify.success(`${saved.name} added`);
      }
      setDraft(null);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function act(m: MemberRow, what: "reset" | "toggle" | "delete") {
    if (what === "delete" && !(await askConfirm(`Delete ${m.name}'s login? This can't be undone.`, { danger: true }))) return;
    setBusy(true); setError(null);
    try {
      if (what === "reset") {
        const pw = generateStrongPassword(10);
        await setMemberPassword(m.id, pw);
        setShown({ id: m.id, name: m.name, mobile: m.mobile, email: m.email, password: pw });
        notify.success(`New password made for ${m.name}`);
      } else if (what === "toggle") {
        const saved = await updateMember(m.id, { active: !m.active });
        setRows((r) => r!.map((x) => (x.id === saved.id ? saved : x)));
        notify.success(`${m.name}'s login switched ${saved.active ? "on" : "off"}`);
      } else {
        await removeMember(m.id);
        setRows((r) => r!.filter((x) => x.id !== m.id));
        notify.success(`${m.name}'s login deleted`);
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const setD = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  // A new person's whose-work follows the role; an existing one keeps what was saved.
  const setRole = (r: StaffRole) => setD(draft?.id ? { role: r } : { role: r, seesAll: SEES_ALL_DEFAULT[r] && giveAll });

  const ceoDraft = draft?.role === "CEO";
  const ticked = (k: EpcModule) => ceoDraft || !!draft?.modules.includes(k);
  const allTicked = giveable.every(ticked);
  const someTicked = giveable.some(ticked);

  return (
    <>
      {shown && (
        <NewPasswordBox
          key={shown.id + shown.password}
          login={{ ...shown, shareText: loginShareText(shown) }}
          onEmail={(to) => emailMemberPassword(shown.id, to, shown.password)}
          onDone={() => setShown(null)}
        />
      )}

      {draft && (
        <Card title={draft.id ? "Edit user" : "New user"}>
          <Row label="Name"><input className={input} value={draft.name} onChange={(e) => setD({ name: e.target.value })} /></Row>
          <Row label="Mobile"><input className={input} inputMode="numeric" value={draft.mobile} onChange={(e) => setD({ mobile: e.target.value.replace(/\D/g, "").slice(0, 10) })} /></Row>
          <Row label="Email"><input className={input} type="email" value={draft.email} onChange={(e) => setD({ email: e.target.value.trim() })} /></Row>
          <Row label="Role">
            <div className="flex gap-2 flex-wrap">{roles.map((r) => <Toggle key={r} label={roleLabel(r, me)} on={draft.role === r} onClick={() => setRole(r)} />)}</div>
          </Row>
          {draft.role !== "SITE" && <>
            <Row label="Features">
              <fieldset disabled={ceoDraft} className="min-w-0 pt-1.5 disabled:opacity-60">
                <label className="flex w-fit items-center gap-2 text-[14px] font-semibold text-text cursor-pointer mb-3">
                  <input type="checkbox" className="h-4 w-4 accent-navy" checked={allTicked}
                    ref={(el) => { if (el) el.indeterminate = someTicked && !allTicked; }}
                    onChange={() => setD({ modules: allTicked ? [] : giveable })} />
                  Select all
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5">
                  {EPC_MODULES.filter((m) => giveable.includes(m.key)).map((m) => (
                    <label key={m.key} className="flex items-center gap-2 text-[14px] text-text cursor-pointer">
                      <input type="checkbox" className="h-4 w-4 accent-navy" checked={ticked(m.key)}
                        onChange={(e) => setD({ modules: e.target.checked ? [...draft.modules, m.key] : draft.modules.filter((x) => x !== m.key) })} />
                      {m.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </Row>
            <Row label="Whose work">
              <fieldset disabled={ceoDraft} className="min-w-0 flex gap-2 flex-wrap disabled:opacity-60">
                {giveAll && <Toggle label="Everyone's work" on={ceoDraft || draft.seesAll} onClick={() => setD({ seesAll: true })} />}
                <Toggle label="Only their own work" on={!ceoDraft && !(giveAll && draft.seesAll)} onClick={() => setD({ seesAll: false })} />
              </fieldset>
            </Row>
          </>}
          {!draft.id && (
            <Row label="Password">
              <div className="flex items-center gap-2">
                <input className={input + " font-mono max-w-[240px]"} value={draft.password} onChange={(e) => setD({ password: e.target.value.replace(/\s/g, "") })} />
                <button type="button" onClick={() => setD({ password: generateStrongPassword(10) })} className="text-[13px] font-semibold text-navy hover:underline whitespace-nowrap">New</button>
              </div>
            </Row>
          )}
          <div className="flex items-center gap-3 pt-1">
            <button type="button" onClick={() => void save()} disabled={busy} className="px-5 py-2.5 rounded-xl text-white text-[14px] font-semibold disabled:opacity-60" style={{ background: NAVY }}>
              {busy ? "Saving…" : draft.id ? "Save" : "Add user"}
            </button>
            <button type="button" onClick={() => { setDraft(null); setError(null); }} className="text-[13px] font-semibold text-text-mid hover:underline">Cancel</button>
            {error && <span className="text-[13px] text-red-600">{error}</span>}
          </div>
        </Card>
      )}

      <Card title="Team members" right={!draft && (
        // The plan's logins, the owner's counted (switched-off ones count too); more is locked.
        (rows?.length ?? 0) >= staffLimit(me) ? (
          <LockedAction label="Add user" why={PLAN_LOCKED_MSG} onClick={() => showPlanLock("More team members", planOf(me) === "pro" ? "max" : "ultra")}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-line bg-white text-text-muted text-[13px] font-semibold" />
        ) : (
          <button type="button" onClick={() => { setDraft(blank()); setError(null); }} className="px-4 py-2 rounded-xl text-white text-[13px] font-semibold" style={{ background: NAVY }}>Add user</button>
        )
      )}>
        {!draft && error && <p className="text-[13px] text-red-600">{error}</p>}
        <div className="overflow-x-auto -mx-5 sm:-mx-6">
          <table className="w-full text-[13.5px] min-w-[880px]">
            <thead>
              <tr className="text-left text-[12px] uppercase tracking-wide text-text-muted border-b border-line">
                <th className="px-5 sm:px-6 py-2.5 font-semibold">User</th>
                <th className="px-3 py-2.5 font-semibold">Mobile</th>
                <th className="px-3 py-2.5 font-semibold">Role</th>
                <th className="px-3 py-2.5 font-semibold">Features</th>
                <th className="px-3 py-2.5 font-semibold">Whose work</th>
                <th className="px-3 py-2.5 font-semibold">Last login</th>
                <th className="px-5 sm:px-6 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {owner && (
                <tr className="border-b border-line">
                  <td className="px-5 sm:px-6 py-3"><div className="font-semibold text-text">{owner.name || "—"}</div>{owner.email && <div className="text-[12px] text-text-muted">{owner.email}</div>}</td>
                  <td className="px-3 py-3 whitespace-nowrap">{owner.mobile ? `+91 ${owner.mobile}` : "—"}</td>
                  <td className="px-3 py-3"><Pill on>{roleLabel("OWNER", me)}</Pill></td>
                  <td className="px-3 py-3 text-text-mid">All</td>
                  <td className="px-3 py-3 text-text-mid">Everyone</td>
                  <td className="px-3 py-3 text-text-muted">—</td>
                  <td className="px-5 sm:px-6 py-3" />
                </tr>
              )}
              {rows.map((m) => (
                <tr key={m.id} className={"border-b border-line last:border-0" + (m.active ? "" : " opacity-60")}>
                  <td className="px-5 sm:px-6 py-3"><div className="font-semibold text-text">{m.name}</div>{m.email && <div className="text-[12px] text-text-muted">{m.email}</div>}</td>
                  <td className="px-3 py-3 whitespace-nowrap">+91 {m.mobile}</td>
                  <td className="px-3 py-3 whitespace-nowrap"><Pill on={m.active}>{m.active ? roleLabel(m.member_role, me) : "Switched off"}</Pill></td>
                  <td className="px-3 py-3 text-text-mid max-w-[260px]">{featuresText(m.member_role, m.modules)}</td>
                  <td className="px-3 py-3 text-text-mid">{whoseText(m)}</td>
                  <td className="px-3 py-3 text-text-muted whitespace-nowrap">{m.last_login_at ? fmtDateTime(m.last_login_at) : "—"}</td>
                  <td className="px-5 sm:px-6 py-3 text-right whitespace-nowrap">
                    {canTouch(m) && (
                      <span className="inline-flex gap-3 text-[13px] font-semibold">
                        <button type="button" disabled={busy} className="text-navy hover:underline"
                          onClick={() => { setDraft(editDraft(m)); setError(null); }}>Edit</button>
                        <button type="button" disabled={busy} className="text-navy hover:underline" onClick={() => void act(m, "reset")}>Reset password</button>
                        <button type="button" disabled={busy} className="text-text-mid hover:underline" onClick={() => void act(m, "toggle")}>{m.active ? "Switch off" : "Switch on"}</button>
                        <button type="button" disabled={busy} className="text-red-600 hover:underline" onClick={() => void act(m, "delete")}>Delete</button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function Pill({ on, children }: { on: boolean; children: React.ReactNode }) {
  return <span className={`px-2.5 py-1 rounded-full text-[12px] font-semibold ${on ? "bg-navy-tint text-navy" : "bg-grey-chip text-[#64748b]"}`}>{children}</span>;
}
