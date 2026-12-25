// Client-side wrappers around the Next.js API routes.
// The actual work (compression, GCS upload, signed URLs) happens on the server
// in /api/upload and /api/document/[id].

import { authHeaders } from "./auth";
import { notify } from "./notify";

type UploadMeta = {
  table: "epc_documents" | "user_application_docs" | "stakeholder_docs";
  category: string;
  business_id?: string;       // EPC docs — admins may pass another business
  stakeholder_id?: string;    // EPC stakeholder docs
  application_id?: string;    // loan app docs
  team_id?: string;           // stakeholder docs — a team member's …
  partner_id?: string;        // … or a partner's (lender / insurance)
  uploaded_by?: "epc" | "admin";
  gps?: { lat: number; lng: number; captured_at: string } | null;
  // Generic metadata bag — server merges into row.metadata. Used by GST R3B
  // to pass { period_type: "present" | "previous" }.
  extraMetadata?: Record<string, unknown>;
  // When true, the existing same-category row (and its GCS object) is
  // replaced. EPC business / team documents (admin-only): deleted before the
  // insert, for the per-category unique indexes (pan_business, gstin,
  // cancelled_cheque, stakeholder_pan). A loan document (an EPC may replace its
  // own): the old rows go only AFTER the new row is in (15/12/2026, replaceDocRow).
  replace?: boolean;
};

export type UploadOk = {
  ok: true;
  id: string;
  storage_path: string;
  mime_type: string;
  original_size_bytes: number;
  stored_size_bytes: number;
};

export type UploadErr = { ok: false; error: string };
/** Where /api/document/[id] looks first (a project document) or only (a lead's file, 0171). */
export type DocStore = "project" | "lead";

export async function uploadDocument(
  file: File,
  meta: UploadMeta,
): Promise<UploadOk | UploadErr> {
  const form = new FormData();
  form.append("file", file);
  form.append("table", meta.table);
  form.append("category", meta.category);
  if (meta.business_id) form.append("business_id", meta.business_id);
  if (meta.stakeholder_id) form.append("stakeholder_id", meta.stakeholder_id);
  if (meta.application_id) form.append("application_id", meta.application_id);
  if (meta.team_id) form.append("team_id", meta.team_id);
  if (meta.partner_id) form.append("partner_id", meta.partner_id);
  if (meta.uploaded_by) form.append("uploaded_by", meta.uploaded_by);
  if (meta.gps) form.append("gps", JSON.stringify(meta.gps));
  if (meta.extraMetadata) form.append("extraMetadata", JSON.stringify(meta.extraMetadata));
  if (meta.replace) form.append("replace", "true");

  const res = await fetch("/api/upload", {
    method: "POST",
    headers: authHeaders(),
    body: form,
  });
  return res.json();
}

// New signature: takes a doc id, not a storage path. The server looks up the
// path via RLS-protected query, then mints a signed GCS URL.
export async function getDocumentUrl(
  docId: string,
  opts?: { download?: boolean; in?: DocStore },
): Promise<string | null> {
  const p = new URLSearchParams();
  if (opts?.download) p.set("download", "1");
  if (opts?.in) p.set("in", opts.in);
  const qs = p.toString() ? `?${p.toString()}` : "";
  const res = await fetch(`/api/document/${docId}${qs}`, {
    headers: authHeaders(),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { ok: boolean; url?: string };
  return data.ok && data.url ? data.url : null;
}

// Click a hidden anchor to a URL that the server signed with
// Content-Disposition: attachment, so the browser saves it instead of
// navigating away.
export function triggerDownload(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Saves a URL (usually a blob: link) as the file `name`. */
export function saveUrl(url: string, name: string) {
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

/** Saves a fetched file (ZIP, PDF, Excel) under the name the server gave it
 *  (Content-Disposition), else `fallback`. */
export async function saveDownload(res: Response, fallback: string): Promise<void> {
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const cd = res.headers.get("content-disposition") || "";
  const m = /filename="?([^"]+)"?/.exec(cd);
  saveUrl(url, m?.[1] || fallback);
  URL.revokeObjectURL(url);
}

/** Saves a stored document under its own file name. */
export async function downloadDocument(docId: string): Promise<void> {
  const url = await getDocumentUrl(docId, { download: true });
  if (url) triggerDownload(url);
}

const OPEN_FAILED = "Couldn't open the document.";
const openTab = (url: string) => window.open(url, "_blank", "noopener");

/** Opens a stored document row in a new tab; shows an error when it can't be signed. */
export async function openDocument(docId: string, opts?: { download?: boolean; in?: DocStore }): Promise<void> {
  const url = await getDocumentUrl(docId, opts);
  if (url) openTab(url);
  else notify.error(OPEN_FAILED);
}

// The loan application's sign-doc route: a signed link for one of its *_path
// columns (the server whitelists the path). Throws only on a network error.
async function postSignDoc(appId: string, path: string, download?: boolean): Promise<string | null> {
  const res = await fetch(`/api/admin/loan-app/${appId}/sign-doc`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(download ? { path, download: true } : { path }),
  });
  const j = await res.json().catch(() => ({}));
  return j?.ok && j.url ? (j.url as string) : null;
}

/** Signed link for a loan application's stored *_path document, or null on any failure. */
export async function signLoanPath(appId: string, path: string, opts?: { download?: boolean }): Promise<string | null> {
  try { return await postSignDoc(appId, path, opts?.download); } catch { return null; }
}

/** Opens a loan document in a new tab, trying in order: a link already signed
 *  (`url`), a *_path column (`path`), a document row (`rowId`). Shows an error when none opens. */
export async function openLoanDoc(appId: string, src: { url?: string; path?: string | null; rowId?: string }): Promise<void> {
  try {
    if (src.url) { openTab(src.url); return; }
    if (src.path) { const u = await postSignDoc(appId, src.path); if (u) { openTab(u); return; } }
    if (src.rowId) { const u = await getDocumentUrl(src.rowId); if (u) { openTab(u); return; } }
    notify.error(OPEN_FAILED);
  } catch { notify.error(OPEN_FAILED); }
}

/** Opens a loan application's stored *_path document in a new tab (the admin
 *  steps' "view existing"); a network error is shown with its message. */
export async function openLoanPath(appId: string, path: string): Promise<void> {
  try {
    const u = await postSignDoc(appId, path);
    if (u) openTab(u);
    else notify.error(OPEN_FAILED);
  } catch (e) {
    notify.error("Couldn't open the document: " + (e as Error).message);
  }
}

export async function deleteDocument(docId: string, opts?: { in?: DocStore }): Promise<boolean> {
  const res = await fetch(`/api/document/${docId}${opts?.in ? `?in=${opts.in}` : ""}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!res.ok) return false;
  const data = (await res.json()) as { ok: boolean };
  return data.ok === true;
}
