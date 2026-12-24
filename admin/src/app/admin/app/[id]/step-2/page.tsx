"use client";

// Loan Application — Step 2 (KYC Verification)
//
// Admin uploads the customer's Aadhaar (front + back). The server
// route /api/admin/loan-app/[id]/extract-aadhaar runs Vision OCR on
// both, cropping any face on the front, and returns extracted fields.
//
// The extracted values PREFILL individual editable Input boxes so the
// admin can correct anything OCR misses (Aadhaar cards vary widely and
// scanned photocopies often lose fields). Every KYC field on this page
// is editable — the OCR is prefill-only, never a hard source of truth.
//
// The FULL 12-digit Aadhaar number is kept (KYC needs it; epc_applications
// is admin-only via RLS). OCR prefills it, the admin can type or correct it,
// and the "xxxxxxxx####" masked form is derived from it at save time. A
// number that isn't exactly 12 digits is saved as NULL, never truncated.
//
// The page frame, section cards and the save / OCR calls come from the
// shared loan-form kit (components/loan-form).

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import DatePicker from "@/components/ui/DatePicker";
import { supabase } from "@/lib/supabase";
import { signLoanPath, openLoanPath } from "@/lib/storage";
import { AADHAAR_RE } from "@/lib/validators";
import { maskedAadhaar } from "@/lib/aadhaar-mask";
import {
  StepHeader, StepLoading, StepNotFound, StepTracker, StepTitle,
  FormSection, H18, FIELD_LABEL, ErrorBox, TickCircle, EyeIcon, TextAreaField, HiddenFileInput,
  EPC_JOIN, postLoanFiles, saveStep, nextStepPath, stepPath, type EpcNames,
} from "@/components/loan-form";

type Loan = {
  id: string;
  status: string;
  current_step: number;
  created_at: string;
  epc_business: EpcNames | null;
};

type ExtractedFields = {
  name:           string | null;
  dob:            string | null;
  gender:         string | null;
  aadhaar_number: string | null;   // full 12 digits from OCR
  aadhaar_masked: string | null;
  care_of:        string | null;
  address:        string | null;
};

type ExtractionResult = {
  fields: ExtractedFields;
  storage_paths: { front: string; back: string; face: string | null };
  face_signed_url: string | null;
};

const GENDER_OPTIONS = ["Male", "Female", "Transgender"];

export default function LoanAppStep2Page() {
  return (
    <AuthGuard allow={["admin"]}>
      <Inner />
    </AuthGuard>
  );
}

function Inner() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  const [loan, setLoan] = useState<Loan | null>(null);
  const [loading, setLoading] = useState(true);

  // Uploads
  const [frontFile, setFrontFile] = useState<File | null>(null);
  const [backFile,  setBackFile]  = useState<File | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<ExtractionResult | null>(null);

  // Editable fields — populated from OCR, but admin can override any of them
  const [name,     setName]     = useState("");
  const [dob,      setDob]      = useState("");
  const [gender,   setGender]   = useState("");
  // Full 12-digit Aadhaar number (product decision: KYC needs the full
  // number). Prefilled from OCR; admin can correct. Masked form is
  // derived from it at save time.
  const [aadhaarNumber, setAadhaarNumber] = useState("");
  const [careOf,   setCareOf]   = useState("");
  const [address,  setAddress]  = useState("");
  const aadhaarInputId = useId(); // ties the "Aadhaar number" label to its box

  // Save
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Signed URL of the STORED Aadhaar front (shown on edit/reload when there's
  // no freshly-picked File), plus a viewer rotation (0/90/180/270).
  const [frontStoredUrl, setFrontStoredUrl] = useState<string | null>(null);
  const [frontRotate, setFrontRotate] = useState(0);

  // Object URL for front-file preview
  const frontPreviewUrl = useMemo(() => {
    if (!frontFile) return null;
    if (frontFile.type === "application/pdf") return null;
    return URL.createObjectURL(frontFile);
  }, [frontFile]);
  useEffect(() => {
    return () => { if (frontPreviewUrl) URL.revokeObjectURL(frontPreviewUrl); };
  }, [frontPreviewUrl]);

  useEffect(() => {
    void (async () => {
      const { data } = await supabase()
        .from("epc_applications")
        .select(
          "id, status, current_step, created_at, " +
          "aadhaar_name, aadhaar_dob, aadhaar_gender, aadhaar_number, aadhaar_number_masked, " +
          "aadhaar_care_of, aadhaar_address, " +
          "aadhaar_front_path, aadhaar_back_path, aadhaar_face_path, " +
          EPC_JOIN,
        )
        .eq("id", params.id)
        .maybeSingle();
      const row = data as unknown as (Loan & Record<string, any>) | null;
      setLoan(row);
      // Prefill from a previous Step 2 save (edit / resume pass). The
      // uploaded state is reconstructed from the stored paths so the
      // extracted panel renders and Next re-saves without forcing a
      // re-upload. No forward-redirect — the whole flow is editable.
      if (row && row.aadhaar_front_path && row.aadhaar_back_path) {
        setUploaded({
          fields: {
            name: row.aadhaar_name, dob: row.aadhaar_dob, gender: row.aadhaar_gender,
            aadhaar_number: row.aadhaar_number, aadhaar_masked: row.aadhaar_number_masked ?? null,
            care_of: row.aadhaar_care_of, address: row.aadhaar_address,
          },
          storage_paths: {
            front: row.aadhaar_front_path,
            back:  row.aadhaar_back_path,
            face:  row.aadhaar_face_path ?? null,
          },
          face_signed_url: null,
        });
        setName(row.aadhaar_name ?? "");
        setDob(row.aadhaar_dob ?? "");
        setGender(row.aadhaar_gender ?? "");
        setAadhaarNumber(row.aadhaar_number ?? "");
        setCareOf(row.aadhaar_care_of ?? "");
        setAddress(row.aadhaar_address ?? "");
        // Sign the stored front image so it renders in the preview on edit
        // (PDF fronts have no inline thumbnail — they fall back to the label).
        if (row.aadhaar_front_path && !/\.pdf$/i.test(String(row.aadhaar_front_path))) {
          const u = await signLoanPath(params.id, row.aadhaar_front_path); // preview is best-effort
          if (u) setFrontStoredUrl(u);
        }
      }
      setLoading(false);
    })();
  }, [params.id]);

  async function runExtraction() {
    if (!loan || !frontFile || !backFile) return;
    setExtractError(null);
    setExtracting(true);
    try {
      const r = await postLoanFiles(loan.id, "extract-aadhaar", { front: frontFile, back: backFile }, "Extraction failed");
      if (!r.ok) {
        setExtractError(r.error);
        setExtracting(false);
        return;
      }
      const data = r.data;
      const result: ExtractionResult = {
        fields:          data.fields,
        storage_paths:   data.storage_paths,
        face_signed_url: data.face_signed_url ?? null,
      };
      setUploaded(result);
      // The uploaded Aadhaar is the source of truth: OVERWRITE the identity fields
      // with whatever this card yielded (only when a value was actually read, so a
      // field OCR couldn't read isn't wiped). This keeps the form consistent with
      // the card just uploaded — and surfaces a wrong-document upload (the admin
      // sees the real cardholder) instead of silently keeping stale/mismatched
      // data. The admin can still correct any field afterwards.
      if (result.fields.name)    setName(result.fields.name);
      if (result.fields.dob)     setDob(result.fields.dob);
      if (result.fields.gender)  setGender(result.fields.gender);
      if (result.fields.care_of) setCareOf(result.fields.care_of);
      if (result.fields.address) setAddress(result.fields.address);
      if (result.fields.aadhaar_number && AADHAAR_RE.test(result.fields.aadhaar_number)) {
        setAadhaarNumber(result.fields.aadhaar_number);
      }
    } catch (e) {
      setExtractError((e as Error)?.message || "Network error.");
    } finally {
      setExtracting(false);
    }
  }

  function clearUploads() {
    setUploaded(null);
    setFrontFile(null);
    setBackFile(null);
    setExtractError(null);
    // Editable fields stay so admin doesn't lose typed edits when swapping the doc.
  }

  const validAadhaar = AADHAAR_RE.test(aadhaarNumber);

  // Saves the step, then opens step `to` (a tracker step) or the next one.
  async function saveAndGo(to?: number) {
    // Admin-only flow: never block on missing fields/docs. A read still running waits.
    if (!loan || saving || extracting) return;
    // A tracker step with no Aadhaar on this page: nothing here to save, and a
    // save would write a blank Aadhaar over the file's (as "Skip this step" does).
    if (to && !uploaded) { router.push(stepPath(loan.id, to)); return; }
    setSaveError(null);
    setSaving(true);
    try {
      // Skippable: send only what's present. A partial Aadhaar number is stored
      // as NULL (never a truncated value), and missing docs send null paths.
      const body = {
        aadhaar_name:          name.trim() || null,
        aadhaar_dob:           dob.trim() || null,
        aadhaar_gender:        gender.trim() || null,
        // No full number: the card's masked copy (on file, or read), so the save keeps it.
        aadhaar_number:        validAadhaar ? aadhaarNumber : maskedAadhaar(aadhaarNumber) ?? maskedAadhaar(uploaded?.fields.aadhaar_masked),
        aadhaar_number_masked: validAadhaar ? "xxxxxxxx" + aadhaarNumber.slice(-4) : null,
        aadhaar_care_of:       careOf.trim() || null,
        aadhaar_address:       address.trim() || null,
        aadhaar_front_path:    uploaded?.storage_paths.front ?? null,
        aadhaar_back_path:     uploaded?.storage_paths.back ?? null,
        aadhaar_face_path:     uploaded?.storage_paths.face ?? null,
      };
      const error = await saveStep(loan.id, 2, body);
      if (error) { setSaveError(error); setSaving(false); return; }
      // A tracker step; else Next (back to the review when opened from its "Edit").
      router.push(to ? stepPath(loan.id, to) : nextStepPath(loan.id, "step-3"));
    } catch (e) {
      setSaveError((e as Error)?.message || "Network error.");
      setSaving(false);
    }
  }

  if (loading) return <StepLoading />;
  if (!loan) return <StepNotFound />;

  return (
    <main className="min-h-screen bg-bg-soft">
      <StepHeader step={2} backTo={`/admin/app/${params.id}/step-1`} />

      <section className="max-w-[900px] mx-auto px-5 sm:px-7 py-8 space-y-6">
        <StepTracker loan={loan} step={2} onStep={extracting ? undefined : (t) => void saveAndGo(t)} />

        <StepTitle title="KYC Verification">
          Upload the customer&rsquo;s Aadhaar card. We&rsquo;ll extract identity details
          automatically — you review, correct if needed, and confirm before saving.
        </StepTitle>

        {/* ─── Upload section ────────────────────────────────── */}
        <FormSection
          title="Aadhaar upload"
          subtitle="Front and back both required."
          className="p-7 space-y-5"
          titleClassName={H18}
        >
          <div className="grid sm:grid-cols-2 gap-4">
            <UploadTile
              label="Aadhaar Front"
              hint="Photo or scan of the front side"
              file={frontFile}
              onSelect={setFrontFile}
              disabled={extracting}
              onViewExisting={!frontFile && uploaded?.storage_paths.front ? () => void openLoanPath(params.id, uploaded.storage_paths.front) : undefined}
            />
            <UploadTile
              label="Aadhaar Back"
              hint="Photo or scan of the back side"
              file={backFile}
              onSelect={setBackFile}
              disabled={extracting}
              onViewExisting={!backFile && uploaded?.storage_paths.back ? () => void openLoanPath(params.id, uploaded.storage_paths.back) : undefined}
            />
          </div>

          <ErrorBox message={extractError} roomy />

          {!uploaded && (
            <div className="flex justify-between items-center pt-1">
              {/* Admin/team flow — any stage is skippable. Skip saves a blank
                  Aadhaar (nulls) via the same route so the step advances, then
                  moves to Step 3; the app stays a draft. */}
              <Button
                type="button"
                variant="outline"
                onClick={() => void saveAndGo()}
                loading={saving}
                disabled={extracting || saving}
              >
                Skip this step →
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={runExtraction}
                loading={extracting}
                disabled={!frontFile || !backFile || extracting}
              >
                {extracting ? "Extracting details…" : "Extract details"}
              </Button>
            </div>
          )}

          {uploaded && (
            <div className="flex items-center justify-between pt-1 border-t border-line pt-4">
              <div className="flex items-center gap-2">
                <TickCircle small />
                <span className="text-[13px] font-semibold text-cc-ink">
                  Uploads captured
                </span>
              </div>
              <button
                type="button"
                onClick={clearUploads}
                className="text-[12px] font-semibold text-warn-ink border border-warn-ink px-3 py-1.5 rounded hover:bg-amber-50"
              >
                Re-upload Aadhaar
              </button>
            </div>
          )}
        </FormSection>

        {/* ─── Extracted / editable details ───────────────────── */}
        {uploaded && (
          <Card className="p-7 space-y-6 bg-white border-cc-line">
            <div className="flex flex-wrap items-center gap-3 justify-between">
              <div>
                <h2 className="font-display font-semibold text-[18px] text-cc-ink">
                  Identity details
                </h2>
                <p className="text-[13px] text-text-mid mt-1">
                  Prefilled from your Aadhaar upload. Correct anything that looks wrong — every field is editable.
                </p>
              </div>
              <span className="text-[11px] px-2.5 py-1 rounded-full bg-cc-wash text-cc-ink font-semibold uppercase tracking-wide border border-cc-line">
                Details Extracted
              </span>
            </div>

            <div className="grid sm:grid-cols-[1fr_180px] gap-6">
              {/* Fields grid */}
              <div className="grid sm:grid-cols-2 gap-4">
                <Input
                  label="Full name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="As on Aadhaar"
                />
                <DatePicker
                  label="Date of birth"
                  value={dob}
                  onChange={setDob}
                  hint="Click the field to open a calendar."
                />
                <div>
                  <label className={FIELD_LABEL}>
                    Gender
                  </label>
                  <div className="flex gap-2">
                    {GENDER_OPTIONS.map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGender(g)}
                        className={[
                          "flex-1 px-3 py-2.5 rounded-input border-2 text-[13px] font-medium transition-colors",
                          gender === g
                            ? "border-cc-green bg-cc-wash text-cc-ink"
                            : "border-line bg-white text-text hover:border-cc-blue",
                        ].join(" ")}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label htmlFor={aadhaarInputId} className={FIELD_LABEL}>
                    Aadhaar number
                  </label>
                  <input
                    id={aadhaarInputId}
                    value={aadhaarNumber.replace(/(\d{4})(?=\d)/g, "$1 ")}
                    onChange={(e) => setAadhaarNumber(e.target.value.replace(/\D/g, "").slice(0, 12))}
                    maxLength={14}
                    inputMode="numeric"
                    placeholder="0000 0000 0000"
                    className={[
                      "w-full px-4 py-3 rounded-input border-2 font-mono text-[16px] tracking-wider outline-none transition-colors bg-white",
                      aadhaarNumber && !validAadhaar
                        ? "border-red-400 focus:border-red-500"
                        : validAadhaar
                        ? "border-cc-green focus:border-cc-green"
                        : "border-line focus:border-cc-blue",
                    ].join(" ")}
                  />
                  <p className="mt-1.5 text-[11px] text-text-muted">
                    12 digits, as printed on the card.
                    {aadhaarNumber && !validAadhaar && " Must be exactly 12 digits."}
                  </p>
                </div>
                <Input
                  label="Care of (S/O, D/O, C/O)"
                  value={careOf}
                  onChange={(e) => setCareOf(e.target.value)}
                  placeholder="e.g. S/O John Doe"
                  hint="Optional. Usually printed on the back of the Aadhaar."
                />
                <TextAreaField label="Address" value={address} onChange={setAddress} placeholder="As on Aadhaar" />
              </div>

              {/* Front / face preview — shows the detected face, a freshly
                  picked front File, or (on edit) the STORED front image, with a
                  rotate control for sideways scans. */}
              <div className="flex flex-col items-center">
                <p className="text-[11px] uppercase tracking-wide text-text-muted font-semibold mb-2">
                  {uploaded.face_signed_url ? "Detected face" : "Front upload"}
                </p>
                <div className="w-full h-[220px] rounded-input border-2 border-cc-line bg-white overflow-hidden flex items-center justify-center">
                  {(() => {
                    const src = uploaded.face_signed_url || frontPreviewUrl || frontStoredUrl;
                    if (!src) {
                      return (
                        <div className="text-center px-4">
                          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#5a8a76" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="mx-auto">
                            <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                            <circle cx="12" cy="13" r="4" />
                          </svg>
                          <p className="text-[11px] text-text-muted mt-2">PDF upload — no thumbnail</p>
                        </div>
                      );
                    }
                    return (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={src}
                        alt="Aadhaar front"
                        className={uploaded.face_signed_url ? "w-full h-full object-cover" : "w-full h-full object-contain"}
                        style={{ transform: `rotate(${frontRotate}deg)`, transition: "transform 0.2s" }}
                      />
                    );
                  })()}
                </div>
                {(uploaded.face_signed_url || frontPreviewUrl || frontStoredUrl) && (
                  <button
                    type="button"
                    onClick={() => setFrontRotate((r) => (r + 90) % 360)}
                    className="mt-2 inline-flex items-center gap-1.5 text-[12px] font-semibold text-cc-blue hover:underline"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 4v6h-6" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" /></svg>
                    Rotate
                  </button>
                )}
              </div>
            </div>
          </Card>
        )}

        {/* ─── Save + Next ────────────────────────────────────── */}
        {uploaded && (
          <Card className="p-6 space-y-4">
            <ErrorBox message={saveError} roomy />
            <div className="flex justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => router.push(`/admin/app/${loan.id}/step-1`)}
              >
                ← Previous
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => void saveAndGo()}
                loading={saving}
                disabled={saving || extracting}
              >
                Next
              </Button>
            </div>
          </Card>
        )}
      </section>
    </main>
  );
}

// ── Upload tile ──────────────────────────────────────────────────────

function UploadTile({
  label, hint, file, onSelect, disabled, onViewExisting,
}: {
  label: string;
  hint?: string;
  file: File | null;
  onSelect: (f: File | null) => void;
  disabled?: boolean;
  // Set when a previously-saved document exists (edit/reload). Opens the stored
  // file via the sign-doc route so the tile shows "uploaded" + a working View
  // even before a new file is picked in this session.
  onViewExisting?: (() => void) | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const has = !!file || !!onViewExisting;

  // Local preview URL for the View button — same File object the user just
  // picked, no round-trip. Revoked on file swap / unmount.
  const previewUrl = useMemo(() => {
    if (!file) return null;
    return URL.createObjectURL(file);
  }, [file]);
  useEffect(() => {
    return () => { if (previewUrl) URL.revokeObjectURL(previewUrl); };
  }, [previewUrl]);

  return (
    <div>
      <p className="block mb-1.5 text-[13px] font-semibold text-text">{label}</p>
      {hint && !has && <p className="mb-2 text-[11px] text-text-muted">{hint}</p>}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        className={[
          "w-full h-[108px] rounded-input border-2 border-dashed transition-colors flex items-center justify-center text-center px-4 relative",
          has
            ? "border-cc-green bg-cc-wash text-cc-ink"
            : "border-cc-blue bg-white text-cc-blue hover:bg-cc-blue-wash",
          disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer",
        ].join(" ")}
      >
        {has ? (
          <div>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#178a5c" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mx-auto mb-1.5">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <polyline points="9 15 11 17 15 13" />
            </svg>
            <p className="text-[13px] font-semibold">{file ? file.name : "Uploaded"}</p>
            <p className="text-[11px] text-text-muted mt-0.5">
              Click to replace
            </p>

            {/* View (eye) — a freshly picked file opens from its local object URL;
                a reloaded document opens via the sign-doc route. */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (file) { if (previewUrl) window.open(previewUrl, "_blank", "noopener"); }
                else onViewExisting?.();
              }}
              disabled={file ? !previewUrl : !onViewExisting}
              title="View uploaded file"
              aria-label="View uploaded file"
              className="absolute top-2 right-2 p-1.5 rounded bg-white/90 border border-cc-line text-cc-blue hover:bg-white hover:border-cc-blue disabled:opacity-50 transition-colors"
            >
              <EyeIcon size="16" />
            </button>
          </div>
        ) : (
          <div>
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="mx-auto mb-2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <p className="text-[13px] font-semibold">Click to upload</p>
            <p className="text-[11px] mt-1">Photo, scan, or PDF</p>
          </div>
        )}
      </button>
      {/* Clears itself after each pick, so the same file can be picked again after "Re-upload". */}
      <HiddenFileInput ref={inputRef} onFile={onSelect} />
    </div>
  );
}
