"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import Card from "@/components/ui/Card";
import FieldGroup from "@/components/ui/FieldGroup";
import StepShell, { STEP_CARD, nextStep } from "../_parts/StepShell";
import FileUpload from "@/components/FileUpload";
import { getBusiness, setBusiness, isImpersonating, logout } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { extractPan, extractGstLegalName } from "@/lib/ocr";
import { GSTIN_RE, PAN_RE } from "@/lib/validators";
import { INDIA_STATES, stateOfGstin } from "@/lib/india-states";
import { BUSINESS_TYPE_OPTIONS, MONTHLY_INSTALLS_OPTIONS, SEGMENT_OPTIONS, SOLAR_EXPERIENCE_OPTIONS } from "@/lib/epc-labels";
import { notify } from "@/lib/notify";

type SuryaGhar = "yes" | "no" | "other" | "";

type Form = {
  business_type: "proprietorship" | "pvt_ltd" | "partnership" | "llp" | "";
  pan_number: string;
  legal_name: string;
  trade_name: string;
  gstin_number: string;
  gst_address: string;
  pm_surya_ghar: SuryaGhar;
  pm_surya_ghar_other: string;
  pm_surya_ghar_capacity: string;
  // The business profile questions (0148).
  business_city: string;
  business_state: string;
  solar_experience: string;
  avg_monthly_installations: string;
  primary_segment: string;
};

const STATE_OPTIONS = INDIA_STATES.map((s) => ({ value: s, label: s }));

const SURYA_GHAR_OPTIONS = [
  { value: "yes",   label: "Yes" },
  { value: "no",    label: "No" },
  { value: "other", label: "Other" },
];

function extraDocLabel(bt: Form["business_type"]): string | null {
  if (bt === "partnership") return "Partnership Deed";
  if (bt === "pvt_ltd")     return "Certificate of Incorporation (COI)";
  if (bt === "llp")         return "LLP Agreement";
  return null;
}

// ── Icons (inline SVG) ──────────────────────────────────────────────
const IconBriefcase = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
  </svg>
);
const IconSun = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
  </svg>
);
const IconIdCard = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="5" width="20" height="14" rx="2" /><circle cx="9" cy="12" r="2" /><path d="M14 10h5M14 14h5M6 16.5a3 3 0 0 1 6 0" />
  </svg>
);
const IconReceipt = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 2h16v20l-4-2-4 2-4-2-4 2V2z" /><path d="M8 7h8M8 11h8M8 15h5" />
  </svg>
);
const IconHash = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />
  </svg>
);
const IconTag = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 12 12 4H4v8l8 8 8-8z" /><circle cx="7.5" cy="7.5" r="1.5" />
  </svg>
);

export default function Step2Page() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [businessId, setBusinessId] = useState<string | null>(null);
  // This PAN / GSTIN is already another EPC's (0124) → onboarding stops here.
  const [taken, setTaken] = useState<{ pan: boolean; gstin: boolean } | null>(null);

  const {
    register, handleSubmit, reset, watch, setValue,
    formState: { errors },
  } = useForm<Form>({
    defaultValues: {
      business_type: "",
      pan_number: "",
      legal_name: "",
      trade_name: "",
      gstin_number: "",
      gst_address: "",
      pm_surya_ghar: "",
      pm_surya_ghar_other: "",
      pm_surya_ghar_capacity: "",
      business_city: "",
      business_state: "",
      solar_experience: "",
      avg_monthly_installations: "",
      primary_segment: "",
    },
  });

  const bt = watch("business_type");
  const suryaGhar = watch("pm_surya_ghar");

  useEffect(() => {
    const biz = getBusiness();
    if (!biz) return;
    setBusinessId(biz.id);
    (async () => {
      const { data } = await supabase()
        .from("epc_business")
        .select(
          "business_type, pan_number, legal_name, trade_name, gstin_number, gst_address, pm_surya_ghar, pm_surya_ghar_other, pm_surya_ghar_capacity, business_city, business_state, solar_experience, avg_monthly_installations, primary_segment",
        )
        .eq("id", biz.id)
        .maybeSingle();
      reset({
        business_type: (data?.business_type as Form["business_type"]) ?? "",
        pan_number: data?.pan_number ?? "",
        legal_name: data?.legal_name ?? "",
        trade_name: data?.trade_name ?? "",
        gstin_number: data?.gstin_number ?? "",
        gst_address: (data as { gst_address?: string | null })?.gst_address ?? "",
        pm_surya_ghar: ((data?.pm_surya_ghar as SuryaGhar) ?? "") as SuryaGhar,
        pm_surya_ghar_other: data?.pm_surya_ghar_other ?? "",
        pm_surya_ghar_capacity: data?.pm_surya_ghar_capacity ?? "",
        business_city: data?.business_city ?? "",
        // The state the GST registration is in, until the EPC picks one.
        business_state: data?.business_state || stateOfGstin(data?.gstin_number),
        solar_experience: data?.solar_experience ?? "",
        avg_monthly_installations: data?.avg_monthly_installations ?? "",
        primary_segment: data?.primary_segment ?? "",
      });
    })();
  }, [reset]);

  // A new sign-up whose PAN / GST registration is already another EPC's — the
  // company is on Capital Craft already (add the user from its partner portal).
  // Only for an EPC onboarding itself (a CC admin working on behalf isn't stopped).
  // True when it's taken (and the stop screen is shown).
  async function alreadyRegistered(pan: string, gstin: string): Promise<boolean> {
    if (isImpersonating() || (!pan.trim() && !gstin.trim())) return false;
    const { data, error } = await supabase().rpc("epc_pan_gst_taken", { p_pan: pan, p_gstin: gstin });
    const t = !error ? (data as { pan?: boolean; gstin?: boolean } | null) : null;
    if (!t?.pan && !t?.gstin) return false;
    setTaken({ pan: !!t.pan, gstin: !!t.gstin });
    return true;
  }

  // OCR runs silently — no user-facing feedback. Fields simply appear
  // populated a moment after upload. EPCs can edit anything wrong.
  async function handlePanUploaded({ file }: { file: File }) {
    try {
      const r = await extractPan(file);
      if (r.ok && r.pan) setValue("pan_number", r.pan, { shouldValidate: true });
      if (r.ok && r.pan) await alreadyRegistered(r.pan, "");
    } catch (e) {
      console.warn("[step-2] PAN OCR silent failure:", e);
    }
  }

  async function handleGstUploaded({ docId, file }: { docId: string; storagePath: string; file: File }) {
    try {
      const r = await extractGstLegalName(file);
      if (!r.ok) return;
      if (r.legal_name) setValue("legal_name", r.legal_name, { shouldValidate: true });
      if (r.trade_name) setValue("trade_name", r.trade_name, { shouldValidate: true });
      if (r.gstin)      setValue("gstin_number", r.gstin,      { shouldValidate: true });
      if (r.address)    setValue("gst_address", r.address,     { shouldValidate: true });
      if (r.gstin && !watch("business_state")) setValue("business_state", stateOfGstin(r.gstin), { shouldValidate: true });
      if (r.gstin) await alreadyRegistered(watch("pan_number") || "", r.gstin);
      // Persist OCR audit trail on the gstin doc row for future debugging.
      try {
        await supabase()
          .from("epc_documents")
          .update({
            metadata: {
              ocr_raw_text: r.raw_text ?? null,
              gstin: r.gstin ?? null,
              legal_name: r.legal_name ?? null,
              trade_name: r.trade_name ?? null,
              address: r.address ?? null,
            },
          })
          .eq("id", docId);
      } catch (e) {
        console.warn("[step-2] gstin metadata write failed:", e);
      }
    } catch (e) {
      console.warn("[step-2] GST OCR silent failure:", e);
    }
  }

  async function onSubmit(values: Form) {
    const biz = getBusiness();
    if (!biz) return;
    // Admin (impersonating) may proceed with anything filled — even no type.
    if (!isImpersonating() && !values.business_type) return notify.error("Please pick a business type.");

    // Admins run onboarding under impersonation — treat as non-draft so
    // every required check is relaxed (admin can skip anything). Real EPCs
    // (status draft, not impersonating) keep all validations.
    const isDraft = biz.status === "draft" && !isImpersonating();

    // ── Draft-only required checks. Legacy/self-edit never re-checked. ──
    if (isDraft) {
      // GST doc present
      const { data: gstDocs } = await supabase()
        .from("epc_documents")
        .select("id")
        .eq("business_id", biz.id)
        .eq("category", "gstin")
        .limit(1);
      if (!gstDocs || gstDocs.length === 0) {
        return notify.error("Please upload the GST registration document to continue.");
      }
      // PAN card doc present
      const { data: panDocs } = await supabase()
        .from("epc_documents")
        .select("id")
        .eq("business_id", biz.id)
        .eq("category", "pan_business")
        .limit(1);
      if (!panDocs || panDocs.length === 0) {
        return notify.error("Please upload the PAN card to continue.");
      }
      // Legal + trade + GSTIN fields
      if (!values.legal_name.trim()) return notify.error("Please enter the Legal name.");
      if (!values.trade_name.trim()) return notify.error("Please enter the Trade name.");
      if (!values.gstin_number.trim()) return notify.error("Please enter the GSTIN.");
      if (!GSTIN_RE.test(values.gstin_number.trim().toUpperCase())) {
        return notify.error("The GSTIN doesn't look valid (expected 15 characters, e.g. 08ATMPS8478D1ZY).");
      }
      // PM Surya Ghar
      if (!values.pm_surya_ghar) return notify.error("Please answer the PM Surya Ghar question.");
      if (values.pm_surya_ghar === "other" && !values.pm_surya_ghar_other.trim()) {
        return notify.error("Please specify which entity you're registered with.");
      }
    }

    // Typed (not read) PAN / GSTIN too — checked before anything is saved.
    if (await alreadyRegistered(values.pan_number, values.gstin_number)) return;

    const current_step = nextStep(biz.current_step, 2);
    setSaving(true);
    const { error } = await supabase()
      .from("epc_business")
      .update({
        business_type: values.business_type,
        pan_number: values.pan_number.toUpperCase(),
        legal_name: values.legal_name.trim() || null,
        trade_name: values.trade_name.trim() || null,
        gstin_number: values.gstin_number.trim().toUpperCase() || null,
        gst_address: values.gst_address.trim() || null,
        pm_surya_ghar: values.pm_surya_ghar || null,
        pm_surya_ghar_other:
          values.pm_surya_ghar === "other"
            ? values.pm_surya_ghar_other.trim() || null
            : null,
        pm_surya_ghar_capacity:
          values.pm_surya_ghar === "yes"
            ? values.pm_surya_ghar_capacity.trim() || null
            : null,
        business_city: values.business_city.trim() || null,
        business_state: values.business_state || null,
        solar_experience: values.solar_experience || null,
        avg_monthly_installations: values.avg_monthly_installations || null,
        primary_segment: values.primary_segment || null,
        current_step,
      })
      .eq("id", biz.id);
    setSaving(false);
    if (error) return notify.error(error.message);
    setBusiness({ ...biz, current_step });
    router.push("/onboarding/step-3");
  }

  const extraLabel = extraDocLabel(bt);
  const isDraft = getBusiness()?.status === "draft" && !isImpersonating();

  // Already on Capital Craft — stop: one company, one partner account.
  if (taken) {
    const what = taken.pan && taken.gstin ? "PAN card and GST registration are" : taken.pan ? "PAN card is" : "GST registration is";
    return (
      <div className="max-w-lg mx-auto mt-10 rounded-2xl border border-warn-line bg-warn-wash p-7 text-center">
        <div className="mx-auto mb-4 grid place-items-center w-12 h-12 rounded-full bg-warn-ink text-white text-[22px] font-bold">!</div>
        <h1 className="font-display text-[22px] font-bold text-cc-ink">Already registered</h1>
        <p className="mt-3 text-[15px] text-cc-ink">This {what} already registered with Capital Craft.</p>
        <p className="mt-2 text-[14px] text-text-mid">To add a user, log in to your company&apos;s partner portal and add them in <b>Settings → Users</b>.</p>
        <div className="mt-6 flex justify-center gap-2 flex-wrap">
          <button type="button" onClick={() => setTaken(null)}
            className="px-4 py-2.5 rounded-xl border border-line bg-white text-[14px] font-semibold text-cc-ink hover:bg-bg-soft">
            Check the documents again
          </button>
          <button type="button" onClick={() => { logout(); router.replace("/login"); }}
            className="px-4 py-2.5 rounded-xl bg-cc-green text-white text-[14px] font-semibold hover:bg-cc-green-hover">
            Log out
          </button>
        </div>
      </div>
    );
  }

  const need = (msg: string) => (isDraft ? msg : false);

  return (
    <StepShell
      title="Business details"
      subtitle={<>Tell us about your EPC entity. {isDraft ? "PAN and GST documents are required." : "Document uploads are optional."}</>}
      back={{ href: "/onboarding/step-1" }}
      actions={
        <Button type="submit" form="onboarding-step-2" variant="primary" loading={saving}>
          Save &amp; continue
        </Button>
      }
    >
      <form id="onboarding-step-2" onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        {/* 1. The business profile — two rows. */}
        <Card className={`${STEP_CARD} grid gap-4 sm:grid-cols-2 xl:grid-cols-4`}>
          <Select
            label="Business type"
            placeholder="Select…"
            options={BUSINESS_TYPE_OPTIONS}
            leftIcon={IconBriefcase}
            {...register("business_type", { required: "Pick a business type" })}
            error={errors.business_type?.message}
          />
          <div className="sm:col-span-2">
            <label className="block mb-1.5 text-[13px] font-medium text-text-mid">Business location</label>
            <div className="grid gap-4 grid-cols-2">
              <Input
                placeholder="City"
                aria-label="City"
                {...register("business_city", {
                  required: need("City is required"),
                  maxLength: { value: 80, message: "Too long" },
                })}
                error={errors.business_city?.message}
              />
              <Select
                aria-label="State"
                placeholder="State"
                options={STATE_OPTIONS}
                {...register("business_state", { required: need("State is required") })}
                error={errors.business_state?.message}
              />
            </div>
          </div>
          <Select
            label="Years in solar business"
            placeholder="Select…"
            options={SOLAR_EXPERIENCE_OPTIONS}
            {...register("solar_experience", { required: need("Please pick one") })}
            error={errors.solar_experience?.message}
          />
          <Select
            label="Average monthly installations"
            placeholder="Select…"
            options={MONTHLY_INSTALLS_OPTIONS}
            {...register("avg_monthly_installations", { required: need("Please pick one") })}
            error={errors.avg_monthly_installations?.message}
          />
          <Select
            label="Primary business segment"
            placeholder="Select…"
            options={SEGMENT_OPTIONS}
            {...register("primary_segment", { required: need("Please pick one") })}
            error={errors.primary_segment?.message}
          />
          <Select
            label="Are you registered with PM Surya Ghar?"
            placeholder="Select…"
            options={SURYA_GHAR_OPTIONS}
            leftIcon={IconSun}
            {...register("pm_surya_ghar", { required: need("Please answer this question") })}
            error={errors.pm_surya_ghar?.message}
          />
          {suryaGhar === "other" && (
            <Input
              label="Which entity are you registered with?"
              placeholder="Entity name"
              {...register("pm_surya_ghar_other", {
                validate: (v) => {
                  if (!isDraft) return true;
                  if (suryaGhar !== "other") return true;
                  if (!v || !v.trim()) return "Please specify the entity";
                  if (v.trim().length > 120) return "Too long";
                  return true;
                },
              })}
              error={errors.pm_surya_ghar_other?.message}
            />
          )}
          {suryaGhar === "yes" && (
            <Input
              label="Total No of installations on PM Surya Ghar Scheme"
              placeholder="e.g. 25"
              inputMode="numeric"
              leftIcon={IconSun}
              {...register("pm_surya_ghar_capacity")}
              error={errors.pm_surya_ghar_capacity?.message}
            />
          )}
        </Card>

        {/* 2. PAN (+ the business-type document) beside GST — each upload is read and fills the fields beside it. */}
        {businessId && (
          <div className="grid gap-4 lg:grid-cols-3 items-start">
            <div className="space-y-4">
              <FieldGroup
                title="PAN card"
                subtitle="Upload a clear photo or scan of your PAN card."
                leftIcon={IconIdCard}
                required={isDraft}
              >
                <FileUpload
                  businessId={businessId}
                  table="epc_documents"
                  category="pan_business"
                  maxFiles={1}
                  compact
                  onUploaded={handlePanUploaded}
                />
                <Input
                  label="PAN number"
                  placeholder="ABCDE1234F"
                  maxLength={10}
                  leftIcon={IconHash}
                  {...register("pan_number", {
                    required: need("PAN is required"),
                    pattern: { value: PAN_RE, message: "Invalid PAN format (AAAAA9999A)" },
                    onChange: (e) => setValue("pan_number", e.target.value.toUpperCase()),
                  })}
                  error={errors.pan_number?.message}
                />
              </FieldGroup>

              {extraLabel && (
                <div className="p-4 bg-white rounded-input border border-line">
                  <FileUpload
                    businessId={businessId}
                    table="epc_documents"
                    category="extra_doc"
                    maxFiles={1}
                    compact
                    label={extraLabel}
                  />
                </div>
              )}
            </div>

            <FieldGroup
              className="lg:col-span-2"
              title="GST registration"
              subtitle="Upload your GST registration certificate."
              leftIcon={IconReceipt}
              required={isDraft}
            >
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="sm:row-span-2">
                  <FileUpload
                    businessId={businessId}
                    table="epc_documents"
                    category="gstin"
                    maxFiles={1}
                    compact
                    onUploaded={handleGstUploaded}
                  />
                </div>
                <Input
                  label="Legal name of business"
                  placeholder="e.g. Acme Solar Pvt Ltd"
                  leftIcon={IconTag}
                  {...register("legal_name", {
                    required: need("Legal name is required"),
                    maxLength: { value: 120, message: "Too long" },
                  })}
                  error={errors.legal_name?.message}
                />
                <Input
                  label="Trade name"
                  placeholder="e.g. Acme Solar"
                  leftIcon={IconTag}
                  {...register("trade_name", {
                    required: need("Trade name is required"),
                    maxLength: { value: 120, message: "Too long" },
                  })}
                  error={errors.trade_name?.message}
                />
                <Input
                  label="GSTIN"
                  placeholder="08ATMPS8478D1ZY"
                  maxLength={15}
                  leftIcon={IconHash}
                  {...register("gstin_number", {
                    required: need("GSTIN is required"),
                    validate: (v) => {
                      if (!isDraft && !v) return true;
                      if (!v) return "GSTIN is required";
                      if (!GSTIN_RE.test(v.trim().toUpperCase())) return "Invalid GSTIN (15 chars)";
                      return true;
                    },
                    onChange: (e) => setValue("gstin_number", e.target.value.toUpperCase()),
                  })}
                  error={errors.gstin_number?.message}
                />
                <Input
                  label="GST Address"
                  placeholder="Principal place of business (as on GST)"
                  leftIcon={IconTag}
                  {...register("gst_address", {
                    maxLength: { value: 300, message: "Too long" },
                  })}
                  error={errors.gst_address?.message}
                />
              </div>
            </FieldGroup>
          </div>
        )}
      </form>
    </StepShell>
  );
}
