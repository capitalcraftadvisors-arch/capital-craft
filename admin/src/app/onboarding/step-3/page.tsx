"use client";

// Step 3 — Proprietor / Directors / Partners (labels by business type).
//
// Each person's PAN and Aadhaar (front, back) are uploaded FIRST: reading them
// (POST /api/admin/epc/[id]/extract-stakeholder) fills name, father's name, DOB,
// Aadhaar number and address — only the empty fields, all still editable. Mobile
// and email are typed. Nothing is copied from the Step-1 contact person (the
// user, 02/12/2026). Two or more people → one tab each, so the page doesn't scroll.
//
// Stakeholders JSONB shape: lib/epc-stakeholders Stakeholder. Aadhaar = TWO slots
// (front + back, 0015); an old single-file upload (stakeholder_aadhaar) shows as
// "Legacy Aadhaar" on the team's page. Required-ness only for an EPC's own draft.

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import DateField from "@/components/ui/DateField";
import Card from "@/components/ui/Card";
import FileUpload from "@/components/FileUpload";
import StepShell, { STEP_CARD, nextStep } from "../_parts/StepShell";
import { getBusiness, setBusiness, isImpersonating } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { MOBILE_RE, EMAIL_RE } from "@/lib/validators";
import { toIsoDate } from "@/lib/dates";
import { normalizeStakeholder, ocrPatch, type Stakeholder, type StakeholderDocKind } from "@/lib/epc-stakeholders";
import { readStakeholderDoc } from "@/lib/ocr";
import { askConfirm } from "@/lib/confirm";
import { notify } from "@/lib/notify";

type BizType = "proprietorship" | "pvt_ltd" | "partnership" | "llp" | null;

type RoleConfig = {
  heading: string;
  roleLabel: string;
  addButtonLabel: string | null;
  defaultDesignation: string;
  minRows: number;
  maxRows: number;
};

function configFor(bt: BizType): RoleConfig {
  switch (bt) {
    case "proprietorship":
      return { heading: "Proprietor details", roleLabel: "Proprietor", addButtonLabel: null, defaultDesignation: "Proprietor", minRows: 1, maxRows: 1 };
    case "pvt_ltd":
      // Private Limited requires at least 2 directors.
      return { heading: "Director details", roleLabel: "Director", addButtonLabel: "+ Add Director", defaultDesignation: "Director", minRows: 2, maxRows: Infinity };
    case "partnership":
    case "llp":
      // Partnership / LLP require at least 2 partners.
      return { heading: "Partner details", roleLabel: "Partner", addButtonLabel: "+ Add Partner", defaultDesignation: "Partner", minRows: 2, maxRows: Infinity };
    default:
      return { heading: "Stakeholders details", roleLabel: "Stakeholder", addButtonLabel: "+ Add Stakeholder", defaultDesignation: "", minRows: 1, maxRows: Infinity };
  }
}

// The documents each person uploads first, in this order.
const DOCS: { cat: "stakeholder_pan" | "stakeholder_aadhaar_front" | "stakeholder_aadhaar_back"; kind: StakeholderDocKind; label: string }[] = [
  { cat: "stakeholder_pan",           kind: "pan",           label: "PAN card" },
  { cat: "stakeholder_aadhaar_front", kind: "aadhaar_front", label: "Aadhaar card (front)" },
  { cat: "stakeholder_aadhaar_back",  kind: "aadhaar_back",  label: "Aadhaar card (back)" },
];

function blankPerson(designation: string): Stakeholder {
  return { id: crypto.randomUUID(), name: "", designation, mobile: "", email: "", father_name: "", dob: "", aadhaar_number: "", aadhaar_address: "" };
}

function persist(businessId: string, rows: Stakeholder[]) {
  return supabase().from("epc_business").update({ stakeholders: rows }).eq("id", businessId);
}

export default function Step3Page() {
  const router = useRouter();
  const [businessId, setBusinessId] = useState<string | null>(null);
  const [businessType, setBusinessType] = useState<BizType>(null);
  const [stakeholders, setStakeholders] = useState<Stakeholder[]>([]);
  const [tab, setTab] = useState(0);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Files uploaded per "<person id>:<category>" (each FileUpload reports its count).
  const [docCount, setDocCount] = useState<Record<string, number>>({});
  // A change not saved yet (typed, read from a document, a person added / removed):
  // saved once typing pauses, and when the page closes — not on every key.
  const dirty = useRef(false);
  const latest = useRef<{ id: string | null; rows: Stakeholder[] }>({ id: null, rows: [] });
  latest.current = { id: businessId, rows: stakeholders };

  const cfg = configFor(businessType);
  // Admin (impersonating) → relaxed like a non-draft self-edit: no required
  // fields / docs. Real EPCs on a draft keep every validation.
  const isDraft = getBusiness()?.status === "draft" && !isImpersonating();

  useEffect(() => {
    const biz = getBusiness();
    if (!biz) return;
    setBusinessId(biz.id);
    (async () => {
      const { data } = await supabase()
        .from("epc_business")
        .select("stakeholders, business_type")
        .eq("id", biz.id)
        .maybeSingle();
      const bt = ((data?.business_type as BizType) ?? null) as BizType;
      const c = configFor(bt);
      setBusinessType(bt);
      const existing = ((data?.stakeholders as unknown[] | null) ?? []).map(normalizeStakeholder);
      if (existing.length === 0) {
        // Blank people, saved straight away — their documents attach to these ids.
        const seeded = Array.from({ length: c.minRows }, () => blankPerson(c.defaultDesignation));
        setStakeholders(seeded);
        void persist(biz.id, seeded);
      } else {
        setStakeholders(existing);
      }
    })();
  }, []);

  useEffect(() => {
    if (!dirty.current || !businessId) return;
    const t = setTimeout(() => {
      dirty.current = false;
      void persist(businessId, latest.current.rows);
    }, 800);
    return () => clearTimeout(t);
  }, [stakeholders, businessId]);
  useEffect(() => () => {
    if (dirty.current && latest.current.id) void persist(latest.current.id, latest.current.rows);
  }, []);

  function change(fn: (arr: Stakeholder[]) => Stakeholder[]) {
    dirty.current = true;
    setStakeholders(fn);
  }

  function updateField(id: string, key: keyof Omit<Stakeholder, "id">, value: string) {
    change((arr) => arr.map((s) => (s.id === id ? { ...s, [key]: value } : s)));
    if (errors[`${id}.${key}`]) {
      setErrors((e) => {
        const c = { ...e };
        delete c[`${id}.${key}`];
        return c;
      });
    }
  }

  // A just-uploaded PAN / Aadhaar → fill that person's empty fields. Silent on a miss.
  async function readDoc(id: string, kind: StakeholderDocKind, file: File) {
    if (!businessId) return;
    const fx = await readStakeholderDoc(businessId, kind, file);
    if (Object.keys(fx).length === 0) return;
    change((arr) => arr.map((s) => (s.id === id ? { ...s, ...ocrPatch(s, fx) } : s)));
  }

  function countDoc(id: string, cat: string, n: number) {
    const k = `${id}:${cat}`;
    setDocCount((m) => (m[k] === n ? m : { ...m, [k]: n }));
  }

  const displayed = businessType === "proprietorship" ? stakeholders.slice(0, 1) : stakeholders;
  const trimmed   = businessType === "proprietorship" ? stakeholders.slice(1)   : [];
  const at = Math.min(tab, Math.max(0, displayed.length - 1));
  const personLabel = (i: number) => (businessType === "proprietorship" ? cfg.roleLabel : `${cfg.roleLabel} ${i + 1}`);

  function addPerson() {
    change((arr) => [...arr, blankPerson(cfg.defaultDesignation)]);
    setTab(displayed.length);
  }

  async function removePerson(id: string) {
    if (!businessId) return;
    const who = stakeholders.find((s) => s.id === id)?.name.trim() || "this person";
    if (!(await askConfirm(`Delete ${who} and their documents? This can't be undone.`, { danger: true }))) return;
    const { data: docs } = await supabase()
      .from("epc_documents")
      .select("storage_path")
      .eq("business_id", businessId)
      .eq("stakeholder_id", id);
    if (docs && docs.length) {
      const paths = (docs as { storage_path: string }[]).map((d) => d.storage_path);
      await supabase().storage.from("epc-docs").remove(paths);
      await supabase().from("epc_documents").delete().eq("business_id", businessId).eq("stakeholder_id", id);
    }
    change((arr) => arr.filter((s) => s.id !== id));
    setTab((t) => Math.max(0, t - 1));
  }

  function validateRows(rows: Stakeholder[]): Record<string, string> {
    const errs: Record<string, string> = {};
    rows.forEach((s) => {
      if (!s.name.trim())        errs[`${s.id}.name`]        = "Required";
      if (!s.designation.trim()) errs[`${s.id}.designation`] = "Required";
      if (!s.mobile.trim())      errs[`${s.id}.mobile`]      = "Required";
      else if (!MOBILE_RE.test(s.mobile)) errs[`${s.id}.mobile`] = "Invalid 10-digit mobile";
      // Email required only for new onboarding. Legacy/self-edit: only
      // validate when non-empty.
      if (isDraft) {
        if (!s.email.trim()) errs[`${s.id}.email`] = "Required";
        else if (!EMAIL_RE.test(s.email.trim())) errs[`${s.id}.email`] = "Invalid email";
      } else if (s.email.trim() && !EMAIL_RE.test(s.email.trim())) {
        errs[`${s.id}.email`] = "Invalid email";
      }
    });
    return errs;
  }
  const hasError = (s: Stakeholder, errs = errors) => Object.keys(errs).some((k) => k.startsWith(`${s.id}.`));
  const docsIn = (s: Stakeholder) => DOCS.every((d) => (docCount[`${s.id}:${d.cat}`] ?? 0) > 0);
  const complete = (s: Stakeholder) => docsIn(s) && !hasError(s, validateRows([s]));

  // Draft-only: every person must have PAN + Aadhaar front + Aadhaar back
  // uploaded (read from the database, not the page). The missing ones, and the
  // first person missing any.
  async function missingMemberDocs(): Promise<{ list: string[]; first: number }> {
    if (!businessId) return { list: [], first: -1 };
    const { data: docs } = await supabase()
      .from("epc_documents")
      .select("stakeholder_id, category")
      .eq("business_id", businessId)
      .in("category", DOCS.map((d) => d.cat));
    const bySh: Record<string, Set<string>> = {};
    for (const d of (docs ?? []) as { stakeholder_id: string | null; category: string }[]) {
      if (!d.stakeholder_id) continue;
      (bySh[d.stakeholder_id] ??= new Set()).add(d.category);
    }
    const list: string[] = [];
    let first = -1;
    displayed.forEach((s, i) => {
      const cats = bySh[s.id] ?? new Set<string>();
      for (const d of DOCS) {
        if (cats.has(d.cat)) continue;
        list.push(`${personLabel(i)}: ${d.label}`);
        if (first < 0) first = i;
      }
    });
    return { list, first };
  }

  async function handleContinue() {
    const biz = getBusiness();
    if (!biz || !businessId) return;

    if (displayed.length < cfg.minRows && !isImpersonating()) {
      notify.error(`Please add at least ${cfg.minRows} ${cfg.roleLabel.toLowerCase()}s' details.`);
      return;
    }

    const errs = validateRows(displayed);
    setErrors(errs);
    // Admin (impersonating) may proceed with whatever is filled.
    if (Object.keys(errs).length > 0 && !isImpersonating()) {
      setTab(Math.max(0, displayed.findIndex((s) => hasError(s, errs))));
      notify.error("Please fix the highlighted fields.");
      return;
    }

    if (isDraft) {
      const missing = await missingMemberDocs();
      if (missing.list.length > 0) {
        setTab(missing.first);
        notify.error("Please upload the following documents:\n\n" + missing.list.join("\n"));
        return;
      }
    }

    setSaving(true);

    for (const t of trimmed) {
      const { data: docs } = await supabase()
        .from("epc_documents")
        .select("storage_path")
        .eq("business_id", businessId)
        .eq("stakeholder_id", t.id);
      if (docs && docs.length) {
        const paths = (docs as { storage_path: string }[]).map((d) => d.storage_path);
        await supabase().storage.from("epc-docs").remove(paths);
        await supabase().from("epc_documents").delete().eq("business_id", businessId).eq("stakeholder_id", t.id);
      }
    }

    const cleaned = displayed.map((s) => ({
      ...s,
      name: s.name.trim(),
      designation: s.designation.trim(),
      mobile: s.mobile.trim(),
      email: s.email.trim(),
      father_name: s.father_name.trim(),
      dob: s.dob.trim(),
      aadhaar_number: s.aadhaar_number.trim(),
      aadhaar_address: s.aadhaar_address.trim(),
    }));

    const current_step = nextStep(biz.current_step, 3);
    dirty.current = false;
    const { error } = await supabase()
      .from("epc_business")
      .update({ stakeholders: cleaned, current_step })
      .eq("id", biz.id);
    setSaving(false);
    if (error) return notify.error(error.message);
    setBusiness({ ...biz, current_step });
    router.push("/onboarding/step-4");
  }

  const multi = !!cfg.addButtonLabel || displayed.length > 1;

  return (
    <StepShell
      title={cfg.heading}
      subtitle={
        businessType === "proprietorship"
          ? "Upload the PAN and Aadhaar first. The details below fill in from them."
          : `Add at least ${cfg.minRows} ${cfg.roleLabel.toLowerCase()}s. Upload each one's PAN and Aadhaar first; the details fill in from them.`
      }
      back={{ href: "/onboarding/step-2" }}
      actions={
        <Button type="button" variant="primary" loading={saving} onClick={handleContinue}>
          Save &amp; continue
        </Button>
      }
    >
      {multi && (
        <div role="tablist" aria-label={cfg.heading} className="mb-3 flex items-center gap-2 flex-wrap">
          {displayed.map((s, i) => {
            const on = i === at;
            const bad = hasError(s);
            const ok = complete(s);
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                id={`person-tab-${s.id}`}
                aria-selected={on}
                aria-controls={`person-${s.id}`}
                onClick={() => setTab(i)}
                className={[
                  "inline-flex items-center gap-2 h-10 px-4 rounded-xl border text-[13.5px] font-semibold transition-colors",
                  on ? "bg-navy text-white border-navy" : "bg-white text-text-mid border-line hover:border-navy hover:text-navy",
                ].join(" ")}
              >
                <span aria-hidden className={["w-2 h-2 rounded-full", bad ? "bg-red-500" : ok ? "bg-green" : on ? "bg-white/50" : "bg-line"].join(" ")} />
                {s.name.trim() || personLabel(i)}
              </button>
            );
          })}
          {cfg.addButtonLabel && stakeholders.length < cfg.maxRows && (
            <button
              type="button"
              onClick={addPerson}
              className="inline-flex items-center h-10 px-4 rounded-xl border border-dashed border-navy/40 text-navy text-[13.5px] font-semibold hover:bg-navy-wash"
            >
              {cfg.addButtonLabel}
            </button>
          )}
        </div>
      )}

      {/* Every person stays mounted (only the open tab shows), so their uploads load once. */}
      {displayed.map((s, i) => (
        <div
          key={s.id}
          id={`person-${s.id}`}
          role={multi ? "tabpanel" : undefined}
          aria-labelledby={multi ? `person-tab-${s.id}` : undefined}
          hidden={i !== at}
        >
          <Card className={STEP_CARD}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display font-semibold text-[16px] text-navy-ink">{personLabel(i)}</h3>
              {displayed.length > 1 && businessType !== "proprietorship" && (
                <button
                  type="button"
                  onClick={() => void removePerson(s.id)}
                  className="text-[13px] text-text-muted hover:text-red-500 transition-colors"
                >
                  Delete
                </button>
              )}
            </div>

            {businessId && (
              <div className="grid gap-4 sm:grid-cols-3">
                {DOCS.map((d) => (
                  <FileUpload
                    key={d.cat}
                    businessId={businessId}
                    stakeholderId={s.id}
                    table="epc_documents"
                    category={d.cat}
                    maxFiles={1}
                    compact
                    label={d.label}
                    onUploaded={({ file }) => void readDoc(s.id, d.kind, file)}
                    onCountChange={(n) => countDoc(s.id, d.cat, n)}
                  />
                ))}
              </div>
            )}

            <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Input
                label="Name"
                placeholder="Full name"
                value={s.name}
                onChange={(e) => updateField(s.id, "name", e.target.value)}
                error={errors[`${s.id}.name`]}
              />
              <Input
                label="Father's Name"
                placeholder="Father's full name"
                value={s.father_name}
                onChange={(e) => updateField(s.id, "father_name", e.target.value)}
              />
              <div className="w-full">
                <label className="block mb-1.5 text-[13px] font-medium text-text-mid">Date of Birth</label>
                <DateField
                  ariaLabel="Date of Birth"
                  value={toIsoDate(s.dob) ?? ""}
                  onChange={(iso) => updateField(s.id, "dob", iso)}
                  className="rounded-input border bg-white py-3 text-[15px] text-text px-3.5 outline-none border-line focus:border-blue"
                />
              </div>
              <Input
                label="Aadhaar No."
                placeholder="12-digit Aadhaar number"
                inputMode="numeric"
                maxLength={12}
                value={s.aadhaar_number}
                onChange={(e) => updateField(s.id, "aadhaar_number", e.target.value.replace(/\D/g, ""))}
              />
              <Input
                label="Address (as per Aadhaar)"
                placeholder="Residential address"
                value={s.aadhaar_address}
                onChange={(e) => updateField(s.id, "aadhaar_address", e.target.value)}
              />
              <Input
                label="Designation"
                placeholder={`e.g. ${cfg.defaultDesignation || "Director, Partner"}`}
                value={s.designation}
                onChange={(e) => updateField(s.id, "designation", e.target.value)}
                error={errors[`${s.id}.designation`]}
              />
              <Input
                label="Mobile"
                placeholder="10-digit mobile"
                inputMode="numeric"
                maxLength={10}
                value={s.mobile}
                onChange={(e) => updateField(s.id, "mobile", e.target.value.replace(/\D/g, ""))}
                error={errors[`${s.id}.mobile`]}
              />
              <Input
                label={isDraft ? "Email" : "Email (optional)"}
                type="email"
                placeholder="name@example.com"
                value={s.email}
                onChange={(e) => updateField(s.id, "email", e.target.value)}
                error={errors[`${s.id}.email`]}
              />
            </div>
          </Card>
        </div>
      ))}
    </StepShell>
  );
}
