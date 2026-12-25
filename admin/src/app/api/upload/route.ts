// POST /api/upload — accepts a multipart file + metadata, writes to GCS,
// inserts the doc row in Supabase using the user's JWT (so RLS still enforces
// access). Same compression as before: images resized to 2000px longest side,
// JPEG quality 75; PDFs pass through unchanged.
//
// The stored name (path + file_name) takes the extension of what is stored —
// .jpg for a re-encoded image (15/12/2026: a PNG kept ".png" on JPEG bytes).
//
// Admin-only features:
//   - replace=true  → before insert, delete the existing same-category row
//     (and its GCS object) for this business/stakeholder.
//     Lets admin overwrite a doc that hits a per-category unique index
//     (pan_business, gstin, cancelled_cheque, stakeholder_pan).
//     A loan document (user_application_docs — the EPC may replace too) has no
//     such index, so it is replaced AFTER the new file and row are in
//     (replaceDocRow, 15/12/2026: a failed upload used to leave the slot empty).
//   - business_id form field → admin acts on behalf of a different EPC.
//
// Audit: every successful epc_documents change writes one admin_edit_log
// row (doc_upload or doc_replace).
//
// table=stakeholder_docs (0106, main admin): a team member's (team_id) or a
// partner's (partner_id) document; `category` is the document's label.
//
// table=epc_project_documents (0129, Partner Portal v2): a file of one project
// (project_id, required) in its document vault — RLS decides who may (Site
// staff on their own projects too). No replace; the reply carries a 1-hour link.
//
// table=epc_lead_documents (0171): a lead's electricity bill, meter photo or rooftop
// photo (lead_id, required), one of each: the new file replaces the older one once it
// is in. RLS follows the lead. The reply carries a 1-hour link.
//
// GSTR-3B (gst_r3b) is the EPC's Owner / Admin's to upload too (0171, Settings → Bank & GST): RLS decides.

import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { uploadBuffer, deleteObject, getSignedReadUrl } from "@/lib/gcs";
import type { JwtClaims } from "@/lib/jwt";
import { err, dbAs, requireLogin } from "@/lib/api";
import { UUID_RE } from "@/lib/validators";
import { compressUpload } from "@/lib/image-compress";
import { isProjectDocCategory } from "@/lib/project-docs";
import { isLeadDocCategory } from "@/lib/lead-docs";
import { errText } from "@/lib/errors";
import { ACCEPTED, safeName } from "@/lib/upload-rules";
import { nameForMime, replaceDocRow, type NewDocRow } from "@/lib/loan-docs-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type AllowedTable = "epc_documents" | "user_application_docs" | "stakeholder_docs" | "epc_project_documents" | "epc_lead_documents";

export async function POST(req: NextRequest) {
  try {
    // ── auth ───────────────────────────────────────────────────────────
    const auth = await requireLogin(req);
    if (auth instanceof Response) return auth;
    const { token, claims } = auth;

    const supabase = dbAs(token);

    // ── parse multipart ────────────────────────────────────────────────
    const form = await req.formData();
    const file = form.get("file") as File | null;
    if (!file) return err("no_file");
    if (!ACCEPTED.has(file.type)) return err("unsupported_file_type");

    const table = (form.get("table") as string) || "";
    const category = (form.get("category") as string) || "";
    if (!table || !category) return err("missing_table_or_category");
    if (table !== "epc_documents" && table !== "user_application_docs" && table !== "stakeholder_docs"
        && table !== "epc_project_documents" && table !== "epc_lead_documents") {
      return err("bad_table");
    }
    const allowedTable = table as AllowedTable;

    const stakeholderId = (form.get("stakeholder_id") as string) || null;
    const applicationId = (form.get("application_id") as string) || null;
    const uploadedBy = (form.get("uploaded_by") as string) || null;
    const gpsRaw = (form.get("gps") as string) || null;
    let gps: { lat: number; lng: number; captured_at: string } | null = null;
    if (gpsRaw) {
      try { gps = JSON.parse(gpsRaw); } catch { gps = null; }
    }

    const extraMetaRaw = (form.get("extraMetadata") as string) || null;
    let extraMetadata: Record<string, unknown> | null = null;
    if (extraMetaRaw) {
      try { extraMetadata = JSON.parse(extraMetaRaw); } catch { extraMetadata = null; }
    }

    // ── target business (admin-on-behalf) ─────────────────────────────
    const requestedBusinessId = (form.get("business_id") as string) || null;
    const targetBusinessId =
      claims.business_type === "admin" && requestedBusinessId
        ? requestedBusinessId
        : claims.business_id;

    if (allowedTable === "user_application_docs" && !applicationId) {
      return err("missing_application_id");
    }
    // Stakeholder documents (0106) belong to ONE team member or partner; the
    // main admin's only (RLS enforces it too).
    const teamId = (form.get("team_id") as string) || null;
    const partnerId = (form.get("partner_id") as string) || null;
    if (allowedTable === "stakeholder_docs") {
      if (claims.business_type !== "admin") return err("admin_only", 403);
      if (!teamId === !partnerId) return err("missing_owner");
    }
    // A project document (0129) belongs to ONE project of the company.
    const projectId = (form.get("project_id") as string) || null;
    if (allowedTable === "epc_project_documents") {
      if (!projectId || !UUID_RE.test(projectId)) return err("missing_project_id");
      if (!isProjectDocCategory(category)) return err("bad_category");
      if ((form.get("replace") as string) === "true") return err("bad_replace");
    }
    // A lead's file (0171) belongs to ONE lead of the company; it replaces the lead's older one.
    const leadId = (form.get("lead_id") as string) || null;
    if (allowedTable === "epc_lead_documents") {
      if (!leadId || !UUID_RE.test(leadId)) return err("missing_lead_id");
      if (!isLeadDocCategory(category)) return err("bad_category");
    }

    // ── replace=true: delete-existing-then-insert ────────────────────
    // Replacing an EPC BUSINESS document (epc_documents) stays admin-only. But
    // an EPC replacing a document on ITS OWN loan application
    // (user_application_docs) is fine — the EPC-facing chatbot/apply flow uses
    // it so one photo/bank slot never duplicates, and RLS scopes the
    // delete + insert to the caller's own rows.
    const replaceFlag = (form.get("replace") as string) === "true";
    if (replaceFlag && allowedTable === "epc_documents" && claims.business_type !== "admin") {
      return err("admin_only_replace", 403);
    }

    // A loan document is replaced after its insert, below (replaceDocRow).
    if (replaceFlag && (allowedTable === "epc_documents" || allowedTable === "stakeholder_docs")) {
      let q = supabase.from(allowedTable).select("id, storage_path").eq("category", category);
      if (allowedTable === "epc_documents") {
        q = q.eq("business_id", targetBusinessId);
        q = stakeholderId
          ? q.eq("stakeholder_id", stakeholderId)
          : q.is("stakeholder_id", null);
      } else {
        q = teamId ? q.eq("team_id", teamId) : q.eq("partner_id", partnerId);
      }
      const { data: existing } = await q;
      if (existing && existing.length > 0) {
        // Row first: a refused delete (RLS, a locked 2nd tranche — 0138) keeps its file.
        for (const e of existing as { id: string; storage_path: string }[]) {
          const { data: gone } = await supabase.from(allowedTable).delete().eq("id", e.id).select("id");
          if (gone?.length) await deleteObject(e.storage_path);
        }
      }
    }

    // ── read + compress ────────────────────────────────────────────────
    const ab = await file.arrayBuffer();
    const input = Buffer.from(ab);
    const originalSize = input.length;

    const { output, mime: outMime } = await compressUpload(input, file.type);

    // ── path ───────────────────────────────────────────────────────────
    // Named by what is stored (a re-encoded image → .jpg), not the upload's name.
    const docUuid = crypto.randomUUID();
    const safeFileName = nameForMime(safeName(file.name, "doc"), outMime);
    const storedName = nameForMime(file.name, outMime);

    let finalPath: string;
    if (allowedTable === "epc_documents") {
      finalPath = stakeholderId
        ? `${targetBusinessId}/${stakeholderId}/${category}/${docUuid}_${safeFileName}`
        : `${targetBusinessId}/${category}/${docUuid}_${safeFileName}`;
    } else if (allowedTable === "stakeholder_docs") {
      finalPath = `stakeholders/${teamId ? `team/${teamId}` : `partner/${partnerId}`}/${docUuid}_${safeFileName}`;
    } else if (allowedTable === "epc_project_documents") {
      finalPath = `projects/${targetBusinessId}/${projectId}/docs/${docUuid}_${safeFileName}`;
    } else if (allowedTable === "epc_lead_documents") {
      finalPath = `leads/${targetBusinessId}/${leadId}/${category}/${docUuid}_${safeFileName}`;
    } else {
      finalPath = `applications/${applicationId}/${category}/${docUuid}_${safeFileName}`;
    }

    // ── upload to GCS ──────────────────────────────────────────────────
    await uploadBuffer(finalPath, output, outMime);

    // ── insert doc row ─────────────────────────────────────────────────
    const mergedMeta: Record<string, unknown> = {};
    if (gps) mergedMeta.gps = gps;
    if (extraMetadata) Object.assign(mergedMeta, extraMetadata);

    const row: Record<string, unknown> = {
      category,
      storage_path: finalPath,
      file_name: storedName,
      mime_type: outMime,
      original_size_bytes: originalSize,
      stored_size_bytes: output.length,
      metadata: Object.keys(mergedMeta).length > 0 ? mergedMeta : null,
    };
    if (allowedTable === "epc_documents") {
      row.business_id = targetBusinessId;
      if (stakeholderId) row.stakeholder_id = stakeholderId;
    } else if (allowedTable === "stakeholder_docs") {
      if (teamId) row.team_id = teamId; else row.partner_id = partnerId;
    } else if (allowedTable === "epc_project_documents") {
      row.business_id = targetBusinessId;
      row.project_id = projectId;
    } else if (allowedTable === "epc_lead_documents") {
      row.business_id = targetBusinessId;
      row.lead_id = leadId;
    } else {
      row.application_id = applicationId;
      row.uploaded_by =
        uploadedBy ?? (claims.business_type === "admin" ? "admin" : "epc");
    }

    // A loan document with replace=true: the new row goes in first, then the
    // older rows of the category (and their files, when nothing else holds them).
    let inserted: { id: string } | null = null;
    let insertErr: { message: string; code?: string } | null = null;
    if (replaceFlag && allowedTable === "user_application_docs") {
      const r = await replaceDocRow(supabase, row as NewDocRow);
      if (r.ok) inserted = r.doc; else insertErr = { message: r.error };
    } else {
      ({ data: inserted, error: insertErr } = await supabase
        .from(allowedTable)
        .insert(row)
        .select("id, storage_path, mime_type, file_name")
        .single());
    }

    if (insertErr || !inserted) {
      await deleteObject(finalPath);
      // A project document refused by RLS / a missing project → plain words.
      if (allowedTable === "epc_project_documents") {
        return err(/row-level|42501|foreign key|23503/.test(`${insertErr?.message} ${insertErr?.code}`)
          ? "You don't have access to add documents to this project." : "Couldn't save the document.", 403);
      }
      if (allowedTable === "epc_lead_documents") {
        return err(/row-level|42501|foreign key|23503/.test(`${insertErr?.message} ${insertErr?.code}`)
          ? "You don't have access to add files to this lead." : "Couldn't save the file.", 403);
      }
      return err(insertErr?.message || "db_insert_failed", 403);
    }

    // A lead's file replaces its older one of the kind, now that the new one is in:
    // rows first (RLS), then the files of the rows that went.
    if (allowedTable === "epc_lead_documents") {
      const { data: gone } = await supabase.from("epc_lead_documents").delete()
        .eq("lead_id", leadId).eq("category", category).neq("id", inserted.id).select("storage_path");
      for (const g of (gone ?? []) as { storage_path: string }[]) await deleteObject(g.storage_path);
    }

    // ── audit (epc_documents only; loan docs have status_history) ─────
    if (allowedTable === "epc_documents") {
      await writeAudit(supabase, claims, {
        business_id: targetBusinessId,
        action: replaceFlag ? "doc_replace" : "doc_upload",
        field: category,
      });
    }

    console.log(
      `[upload] ${file.type} → ${outMime} | original=${originalSize}B stored=${output.length}B reduction=${(
        ((originalSize - output.length) / Math.max(1, originalSize)) * 100
      ).toFixed(1)}% path=${finalPath} replace=${replaceFlag}`,
    );

    return NextResponse.json({
      ok: true,
      id: inserted.id,
      storage_path: finalPath,
      mime_type: outMime,
      original_size_bytes: originalSize,
      stored_size_bytes: output.length,
      // A project document shows in its vault, a lead's file in the lead, straight away (1-hour link).
      ...(allowedTable === "epc_project_documents" || allowedTable === "epc_lead_documents"
        ? { url: await getSignedReadUrl(finalPath, 3600).catch(() => "") }
        : {}),
    });
  } catch (e: unknown) {
    const msg = errText(e);
    console.error("[upload] error:", msg);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

// Best-effort audit write. Failure logs but does not block the upload.
async function writeAudit(
  supabase: SupabaseClient,
  claims: JwtClaims,
  row: { business_id: string; action: string; field?: string; old_value?: string | null; new_value?: string | null },
) {
  try {
    await supabase.from("admin_edit_log").insert({
      business_id: row.business_id,
      actor: claims.business_type === "admin" ? "admin" : "epc",
      actor_id: claims.business_id,
      action: row.action,
      field: row.field ?? null,
      old_value: row.old_value ?? null,
      new_value: row.new_value ?? null,
    });
  } catch (e) {
    console.warn("[upload] audit insert failed:", e);
  }
}
