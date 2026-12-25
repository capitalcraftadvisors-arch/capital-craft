// GET    /api/document/[id]  → { ok, url }   1-hour V4 signed URL for viewing
// DELETE /api/document/[id]  → { ok }        deletes row (RLS) + GCS object
//
// Access control: we look up the doc using the user's JWT, so RLS decides
// whether they're allowed to see it (own data, or admin).
//
// Project documents (epc_project_documents, 0129 — the Partner Portal v2 vault)
// are found too; ?in=project looks there first (one read instead of four). A lead's
// files (epc_lead_documents, 0171) only with ?in=lead.
//
// GSTR-3B rows: RLS lets the Capital Craft team and the EPC's Owner / Admin (0171) read them.
//
// A loan document's file can also sit in a *_path column of the loan (15/12/2026):
// DELETE clears those too — lib/loan-docs-server unlinkLoanFile.

import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deleteObject, getSignedReadUrl } from "@/lib/gcs";
import { err, dbAs, requireLogin } from "@/lib/api";
import { errText } from "@/lib/errors";
import { nameForMime, unlinkLoanFile } from "@/lib/loan-docs-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type FoundRow = {
  id: string; storage_path: string; category: string;
  business_id?: string; application_id?: string; mime_type?: string | null;
};
type Found =
  | ({ table: "epc_documents" } & FoundRow)
  | ({ table: "user_application_docs" } & FoundRow)
  | ({ table: "stakeholder_docs" } & FoundRow)
  | ({ table: "epc_project_documents" } & FoundRow)
  | ({ table: "epc_lead_documents" } & FoundRow);

// Extra columns for one call only, so the frequent GET (thumbnails) reads no more
// than before: `mime` for a download's file name, `loan` for DELETE.
type FindMore = { mime?: boolean; loan?: boolean };

async function findProjectDoc(supabase: SupabaseClient, id: string, more: FindMore): Promise<Found | null> {
  const p = await supabase
    .from("epc_project_documents")
    .select(`id, storage_path, category${more.mime ? ", mime_type" : ""}`)
    .eq("id", id)
    .maybeSingle();
  return p.data ? { table: "epc_project_documents", ...(p.data as unknown as FoundRow) } : null;
}

async function findLeadDoc(supabase: SupabaseClient, id: string, more: FindMore): Promise<Found | null> {
  const l = await supabase
    .from("epc_lead_documents")
    .select(`id, storage_path, category${more.mime ? ", mime_type" : ""}`)
    .eq("id", id)
    .maybeSingle();
  return l.data ? { table: "epc_lead_documents", ...(l.data as unknown as FoundRow) } : null;
}

async function findDoc(supabase: SupabaseClient, id: string, projectFirst = false, more: FindMore = {}): Promise<Found | null> {
  const m = more.mime ? ", mime_type" : "";
  if (projectFirst) {
    const p = await findProjectDoc(supabase, id, more);
    if (p) return p;
  }

  const e = await supabase
    .from("epc_documents")
    .select(`id, storage_path, category, business_id${m}`)
    .eq("id", id)
    .maybeSingle();
  if (e.data) return { table: "epc_documents", ...(e.data as unknown as FoundRow) };

  const u = await supabase
    .from("user_application_docs")
    .select(`id, storage_path, category${more.loan ? ", application_id" : ""}${m}`)
    .eq("id", id)
    .maybeSingle();
  if (u.data) return { table: "user_application_docs", ...(u.data as unknown as FoundRow) };

  // Team member / partner documents (0106) — the main admin's only, by RLS.
  const s = await supabase
    .from("stakeholder_docs")
    .select(`id, storage_path, category${m}`)
    .eq("id", id)
    .maybeSingle();
  if (s.data) return { table: "stakeholder_docs", ...(s.data as unknown as FoundRow) };

  // A project's document (0129) — whoever sees the project, by RLS.
  return projectFirst ? null : findProjectDoc(supabase, id, more);
}

// Last path segment (the stored file name) for the download's saved filename.
function baseName(p: string): string {
  const seg = p.split("/").pop() || "document";
  return seg || "document";
}

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireLogin(req);
    if (auth instanceof Response) return auth;
    const { token } = auth;

    const supabase = dbAs(token);
    const download = req.nextUrl.searchParams.get("download") === "1";
    const where = req.nextUrl.searchParams.get("in");
    const doc = where === "lead"
      ? await findLeadDoc(supabase, params.id, { mime: download })
      : await findDoc(supabase, params.id, where === "project", { mime: download });
    if (!doc) return err("not_found", 404);

    // ?download=1 → force a save (Content-Disposition: attachment) under the
    // object's own file name; otherwise a plain inline-viewable URL. The name
    // takes the stored type's extension (15/12/2026: a PNG saved as JPEG
    // downloaded as ".png").
    const url = await getSignedReadUrl(
      doc.storage_path,
      3600,
      download ? { downloadName: nameForMime(baseName(doc.storage_path), doc.mime_type) } : undefined,
    );
    return NextResponse.json({ ok: true, url });
  } catch (e: unknown) {
    const msg = errText(e);
    console.error("[document GET] error:", msg);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireLogin(req);
    if (auth instanceof Response) return auth;
    const { token, claims } = auth;

    const supabase = dbAs(token);
    const where = req.nextUrl.searchParams.get("in");
    const doc = where === "lead"
      ? await findLeadDoc(supabase, params.id, {})
      : await findDoc(supabase, params.id, where === "project", { loan: true });
    if (!doc) return err("not_found", 404);

    // A project document: RLS lets only the Owner / Admin or whoever added it
    // delete — a refused delete removes no row, so the file stays too.
    if (doc.table === "epc_project_documents") {
      const { data: gone, error: pErr } = await supabase
        .from("epc_project_documents")
        .delete()
        .eq("id", params.id)
        .select("id");
      if (pErr || !gone?.length) return err("You can delete only the documents you added.", 403);
      await deleteObject(doc.storage_path);
      return NextResponse.json({ ok: true });
    }
    // A lead's file: whoever may change the lead (RLS through epc_leads, 0171).
    if (doc.table === "epc_lead_documents") {
      const { data: gone, error: lErr } = await supabase
        .from("epc_lead_documents")
        .delete()
        .eq("id", params.id)
        .select("id");
      if (lErr || !gone?.length) return err("You don't have access to delete this file.", 403);
      await deleteObject(doc.storage_path);
      return NextResponse.json({ ok: true });
    }

    // Delete the row first; RLS decides whether they may. A refused delete
    // removes no row and no error (15/12/2026: the file was deleted anyway,
    // leaving the row pointing at nothing) — then the file stays too.
    const { data: gone, error: dbErr } = await supabase
      .from(doc.table)
      .delete()
      .eq("id", params.id)
      .select("id");
    if (dbErr || !gone?.length) return err(dbErr?.message || "forbidden", 403);

    // Then the file. A loan document's file can also sit in a *_path column or
    // another row (15/12/2026): the columns are cleared and the file deleted
    // only when no row still holds it. Best-effort: an orphan is harmless.
    if (doc.table === "user_application_docs" && doc.application_id) {
      const { error: unlinkErr } = await unlinkLoanFile(supabase, doc.application_id, doc.storage_path, "keep");
      if (unlinkErr) console.warn("[document DELETE] loan path columns:", unlinkErr);
    } else {
      await deleteObject(doc.storage_path);
    }

    // Audit (epc_documents only).
    if (doc.table === "epc_documents" && doc.business_id) {
      try {
        await supabase.from("admin_edit_log").insert({
          business_id: doc.business_id,
          actor: claims.business_type === "admin" ? "admin" : "epc",
          actor_id: claims.business_id,
          action: "doc_delete",
          field: doc.category,
        });
      } catch (e) {
        console.warn("[document DELETE] audit insert failed:", e);
      }
    }

    return NextResponse.json({ ok: true });
  } catch (e: unknown) {
    const msg = errText(e);
    console.error("[document DELETE] error:", msg);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
