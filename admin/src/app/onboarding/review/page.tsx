"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import StepShell from "../_parts/StepShell";
import { getBusiness, setBusiness, isImpersonating, endImpersonation, authHeaders, routeForBusiness, logout } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { PAN_RE } from "@/lib/validators";
import { notify } from "@/lib/notify";
import { referralLabel } from "@/lib/epc-stakeholders";
import {
  BUSINESS_TYPE_LABEL, MONTHLY_INSTALLS_OPTIONS, SEGMENT_OPTIONS, SOLAR_EXPERIENCE_OPTIONS,
  cityState, maskAcct, optionLabel, peopleHeading,
} from "@/lib/epc-labels";

type BizFull = {
  contact_name: string | null;
  contact_mobile: string | null;
  contact_email: string | null;
  contact_designation: string | null;
  referral_source: string | null;
  referral_source_other: string | null;
  business_type: string | null;
  trade_name: string | null;
  pan_number: string | null;
  gstin_number: string | null;
  business_city: string | null;
  business_state: string | null;
  solar_experience: string | null;
  avg_monthly_installations: string | null;
  primary_segment: string | null;
  stakeholders: { id: string; name: string; designation: string }[] | null;
  bank_account_number: string | null;
  bank_ifsc: string | null;
  bank_name: string | null;
};

const COLS =
  "contact_name, contact_mobile, contact_email, contact_designation, referral_source, referral_source_other, " +
  "business_type, trade_name, pan_number, gstin_number, business_city, business_state, solar_experience, " +
  "avg_monthly_installations, primary_segment, stakeholders, bank_account_number, bank_ifsc, bank_name";

export default function ReviewPage() {
  const router = useRouter();
  const [biz, setBiz] = useState<BizFull | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Submitted: the one-time password went to this verified email; the EPC logs in again.
  const [sentTo, setSentTo] = useState<string | null>(null);

  useEffect(() => {
    const b = getBusiness();
    if (!b) return;
    (async () => {
      const { data } = await supabase().from("epc_business").select(COLS).eq("id", b.id).maybeSingle();
      setBiz(data as unknown as BizFull);
    })();
  }, []);

  function missingRequired(b: BizFull): string[] {
    const out: string[] = [];
    if (!b.contact_name?.trim()) out.push("Contact name");
    if (!b.contact_mobile?.trim()) out.push("Mobile");
    if (!b.contact_designation?.trim()) out.push("Designation");
    if (!b.business_type) out.push("Business type");
    if (!b.pan_number || !PAN_RE.test(b.pan_number)) out.push("Valid PAN");
    const sh = b.stakeholders ?? [];
    const validSH = sh.filter((s) => s.name?.trim() && s.designation?.trim());
    if (validSH.length === 0) out.push("At least one member");
    return out;
  }

  async function submit() {
    if (!biz) return;
    // Admin (impersonating) can submit an incomplete profile; real EPCs
    // must complete the required fields first.
    const missing = missingRequired(biz);
    if (missing.length && !isImpersonating()) {
      notify.error(`Please complete: ${missing.join(", ")}.`);
      return;
    }
    const b = getBusiness();
    if (!b) return;

    // Two paths:
    //   1. Initial submit (status='draft' coming in) — an EPC's own: the server
    //      emails a one-time password to the verified email, then flips status
    //      to under_review (/api/epc/onboarding/submit); the session ends and the
    //      EPC logs in again with it. The team's on-behalf submit flips status here.
    //   2. Self-edit submit (status='under_review' AND a snapshot exists in
    //      localStorage from the "Edit Dashboard" click) — call
    //      /api/epc/submit-self-edit which writes audit rows for whatever
    //      changed and flips epc_self_edited=true. Status stays.
    const isSelfEdit = b.status === "under_review";
    setSubmitting(true);

    if (isSelfEdit) {
      let snap: string | null = null;
      try { snap = localStorage.getItem("cc_self_edit_snapshot"); } catch { /* blocked */ }
      // No snapshot = not an edit started from Status → Edit — nothing to send,
      // and the one-time edit stays unused.
      if (!snap) { setSubmitting(false); router.replace(routeForBusiness(b)); return; }
      const before = JSON.parse(snap);
      const res = await fetch("/api/epc/submit-self-edit", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ before }),
      });
      const data = await res.json();
      setSubmitting(false);
      if (!data.ok) {
        return notify.error("Couldn't save your changes: " + (data.error ?? "unknown"));
      }
      localStorage.removeItem("cc_self_edit_snapshot");
      // Update cached business so AuthGuard reflects the lock.
      const next = { ...b, status: "under_review" as const, epc_self_edited: true };
      setBusiness(next);
      router.replace(routeForBusiness(next)); // Back doesn't return to the submitted review
      return;
    }

    if (b.status === "draft" && !isImpersonating()) {
      try {
        const res = await fetch("/api/epc/onboarding/submit", { method: "POST", headers: authHeaders() });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          setSubmitting(false);
          notify.error(data?.error || `Couldn't submit (HTTP ${res.status}).`);
          // Step 1 was filled before emails were verified → back there to verify it.
          if (/verify your email/i.test(String(data?.error ?? ""))) router.push("/onboarding/step-1");
          return;
        }
        // The session ends here: the next login uses the one-time password and sets their own.
        logout();
        setSentTo(String(data.sentTo ?? ""));
      } catch (err) {
        notify.error("Network error: " + (err as Error).message);
      }
      setSubmitting(false);
      return;
    }

    const { error } = await supabase()
      .from("epc_business")
      .update({ status: "under_review", submitted_at: new Date().toISOString() })
      .eq("id", b.id);
    setSubmitting(false);
    if (error) return notify.error(error.message);
    if (isImpersonating()) {
      // The Capital Craft team added this EPC on its behalf — back to the team's
      // own login, on the EPC's profile (never the EPC's portal under the team's login).
      endImpersonation();
      router.replace(`/admin/epc/${b.id}/view`);
      return;
    }
    setBusiness({ ...b, status: "under_review" });
    router.replace("/dashboard"); // straight into the Partner Portal; Back doesn't return here
  }

  if (sentTo !== null) {
    return (
      <section className="max-w-xl w-full mx-auto mt-2 sm:mt-6 rounded-2xl border border-line bg-white p-7 sm:p-9 text-center shadow-md" aria-labelledby="submitted-title">
        <span className="mx-auto grid place-items-center w-14 h-14 rounded-full bg-cc-green text-white text-[26px] font-bold" aria-hidden>✓</span>
        <h1 id="submitted-title" className="mt-4 font-display text-[24px] font-bold text-navy-ink">Profile submitted</h1>
        <p className="mt-2 text-[15px] text-text-mid">
          We have sent a one-time password (OTP) to your verified email{sentTo ? <> <b className="text-text">{sentTo}</b></> : null}.
        </p>
        <p className="mt-1 text-[15px] text-text-mid">Please log in again with the same mobile number and use the OTP to set your password.</p>
        <Button type="button" variant="primary" className="mt-6" onClick={() => router.replace("/login")}>Log in again</Button>
      </section>
    );
  }

  if (!biz) {
    return <p className="text-text-muted">Loading…</p>;
  }

  const missing = missingRequired(biz);
  const people = biz.stakeholders ?? [];

  return (
    <StepShell
      title="Review & submit"
      subtitle="Check everything before you send your profile for verification."
      back={{ href: "/onboarding/step-5" }}
      actions={
        <>
          <Button type="button" variant="outline" onClick={() => router.push("/onboarding/step-1")}>
            Edit details
          </Button>
          <Button type="button" variant="grad" loading={submitting} onClick={submit}>
            {getBusiness()?.status === "under_review" ? "Submit changes" : "Submit for verification"}
          </Button>
        </>
      }
    >
      {missing.length > 0 && (
        <Card className="p-4 mb-4 border-red-200 bg-red-50">
          <p className="text-[13px] text-red-700">
            Missing required fields: {missing.join(", ")}.
          </p>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 items-start">
        <Section title="Identity">
          <Row k="Name" v={biz.contact_name} />
          <Row k="Mobile" v={biz.contact_mobile} />
          <Row k="Email" v={biz.contact_email} />
          <Row k="Designation" v={biz.contact_designation} />
          <Row k="How did you know about us?" v={referralLabel(biz.referral_source, biz.referral_source_other)} />
        </Section>

        <Section title="Business">
          <Row k="Type" v={biz.business_type ? BUSINESS_TYPE_LABEL[biz.business_type] ?? biz.business_type : null} />
          <Row k="Trade name" v={biz.trade_name} />
          <Row k="PAN" v={biz.pan_number} />
          <Row k="GSTIN" v={biz.gstin_number} />
          <Row k="Location" v={cityState(biz.business_city, biz.business_state)} />
          <Row k="Years in solar" v={optionLabel(SOLAR_EXPERIENCE_OPTIONS, biz.solar_experience)} />
          <Row k="Monthly installations" v={optionLabel(MONTHLY_INSTALLS_OPTIONS, biz.avg_monthly_installations)} />
          <Row k="Segment" v={optionLabel(SEGMENT_OPTIONS, biz.primary_segment)} />
        </Section>

        <Section title={peopleHeading(biz.business_type)}>
          {people.length === 0 ? <Empty /> : people.map((s) => (
            <Row key={s.id} k={s.name} v={s.designation} />
          ))}
        </Section>

        <Section title="Bank">
          <Row k="Account" v={biz.bank_account_number ? maskAcct(biz.bank_account_number) : null} />
          <Row k="IFSC" v={biz.bank_ifsc} />
          <Row k="Bank name" v={biz.bank_name} />
        </Section>
      </div>
    </StepShell>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="p-5">
      <h3 className="font-display font-semibold text-[16px] text-navy-ink mb-3">{title}</h3>
      <dl className="grid gap-1.5">{children}</dl>
    </Card>
  );
}
function Row({ k, v }: { k: string; v: string | null | undefined }) {
  return (
    <div className="flex gap-4 text-[13px]">
      <dt className="text-text-muted min-w-[140px]">{k}</dt>
      <dd className="text-text">{v || <span className="text-text-muted">—</span>}</dd>
    </div>
  );
}
function Empty() { return <p className="text-[13px] text-text-muted">Nothing added.</p>; }
