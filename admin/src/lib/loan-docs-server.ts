// Server-only helpers for stored loan documents (15/12/2026):
//   replaceDocRow          replace a document kept as a user_application_docs row
//   unlinkLoanFile         a file is being deleted — clear every place that points at it
//   deleteUnusedLoanFiles  delete replaced files that nothing points at any more
//   isOwnLoanPath          a storage path lies in the loan's own folder
//   nameForMime, sniffMime, storedFileMime   the real type of a stored file
//
// replaceDocRow — order matters (routes deleted first, so a failed insert left
// the slot empty for good): the caller has already uploaded the new file →
// insert its row → only then remove the older rows of that category. An old
// file is deleted only when its row really went (RLS / the 0138 lock keep
// theirs) and nothing else on the loan still points at it — another row, or a
// *_path column.
//
// A deleted file also ends a lender's 90-day email link to it (lib/file-links);
// the lender pack ZIP is a separate copy and stays.
//
// Runs under the caller's SupabaseClient (its JWT, so RLS applies). Do NOT
// import this file from client code (it loads GCS).

import type { SupabaseClient } from "@supabase/supabase-js";
import { deleteObject, readHead } from "@/lib/gcs";
import { LOAN_PATH_COLUMNS } from "@/lib/loan-doc-checklist";

export type NewDocRow = {
  application_id: string;
  category: string;
  storage_path: string;
  file_name?: string | null;
  mime_type?: string | null;
  uploaded_by?: string | null;
  original_size_bytes?: number | null;
  stored_size_bytes?: number | null;
  metadata?: Record<string, unknown> | null;
};
export type SavedDocRow = { id: string; storage_path: string; mime_type: string | null; file_name: string | null };
export type ReplaceDocResult = { ok: true; doc: SavedDocRow; removed: number } | { ok: false; error: string };

const PATH_COLS = LOAN_PATH_COLUMNS.join(", ");

/** The path lies in the loan's own folder, applications/{appId}/ — where every
 *  live writer stores. A path outside it (another loan's file) is never saved
 *  onto, or deleted with, this loan. */
export function isOwnLoanPath(appId: string, p: unknown): p is string {
  return typeof p === "string" && !!appId && p.startsWith(`applications/${appId}/`) && !p.split("/").includes("..");
}

// On { ok: false } nothing was changed — the caller removes its own new upload
// if it wants to. opts.keepFiles: drop the old rows but never their files.
export async function replaceDocRow(
  db: SupabaseClient,
  row: NewDocRow,
  opts: { keepFiles?: boolean } = {},
): Promise<ReplaceDocResult> {
  const { data: doc, error } = await db.from("user_application_docs").insert(row)
    .select("id, storage_path, mime_type, file_name").single<SavedDocRow>();
  if (error || !doc) return { ok: false, error: error?.message || "db_insert_failed" };

  // One read of the loan's rows: the older ones of this category, and every
  // path still in use. If it fails the old rows stay (a duplicate, never a loss).
  const { data: rows, error: readErr } = await db.from("user_application_docs")
    .select("id, category, storage_path").eq("application_id", row.application_id);
  if (readErr) console.warn("[replaceDocRow] read rows:", readErr.message);
  const all = (rows ?? []) as { id: string; category: string; storage_path: string | null }[];
  const old = all.filter((r) => r.category === row.category && r.id !== doc.id);
  if (!old.length) return { ok: true, doc, removed: 0 };

  const { data: gone, error: delErr } = await db.from("user_application_docs")
    .delete().in("id", old.map((r) => r.id)).select("id, storage_path");
  if (delErr) console.warn("[replaceDocRow] delete old rows:", delErr.message);
  const goneRows = (gone ?? []) as { id: string; storage_path: string | null }[];
  if (!goneRows.length || opts.keepFiles) return { ok: true, doc, removed: goneRows.length };

  const goneIds = new Set(goneRows.map((r) => r.id));
  await deleteUnusedLoanFiles(db, row.application_id, goneRows.map((r) => r.storage_path), {
    rowPaths: [doc.storage_path, ...all.filter((r) => !goneIds.has(r.id)).map((r) => r.storage_path)],
  });
  return { ok: true, doc, removed: goneRows.length };
}

/**
 * Deletes the replaced files in `paths` that nothing on the loan points at any
 * more — no user_application_docs row, no *_path column — and only from the
 * loan's own folder. `known.rowPaths` / `known.colPaths`: what the caller has
 * just read (saves that read). A read that fails keeps every file (an orphan,
 * never a dangling link). Answers how many files were deleted.
 */
export async function deleteUnusedLoanFiles(
  db: SupabaseClient,
  appId: string,
  paths: Iterable<string | null | undefined>,
  known: { rowPaths?: Iterable<string | null>; colPaths?: Iterable<unknown> } = {},
): Promise<number> {
  let todo = [...new Set(paths)].filter((p): p is string => isOwnLoanPath(appId, p));
  if (!todo.length) return 0;

  let rowPaths = known.rowPaths;
  if (!rowPaths) {
    const { data, error } = await db.from("user_application_docs").select("storage_path")
      .eq("application_id", appId).in("storage_path", todo);
    if (error) { console.warn("[deleteUnusedLoanFiles] read rows:", error.message); return 0; }
    rowPaths = ((data ?? []) as { storage_path: string | null }[]).map((r) => r.storage_path);
  }
  const inRows = new Set(rowPaths);
  todo = todo.filter((p) => !inRows.has(p));
  if (!todo.length) return 0;

  let colPaths = known.colPaths;
  if (!colPaths) {
    const { data: app, error } = await db.from("epc_applications").select(PATH_COLS)
      .eq("id", appId).maybeSingle<Record<string, unknown>>();
    if (error || !app) return 0; // can't confirm — keep the files
    colPaths = LOAN_PATH_COLUMNS.map((c) => app[c]);
  }
  const inCols = new Set(colPaths);
  todo = todo.filter((p) => !inCols.has(p));

  for (const p of todo) await deleteObject(p);
  return todo.length;
}

/**
 * A loan file is being deleted. One file can sit in a *_path column AND a
 * user_application_docs row (the applicant / rooftop photo, the read bank
 * statement, a photo swap-roles re-filed as "other"); each delete route used
 * to clear only its own place, so the other kept pointing at a deleted file —
 * the profile still showed it, the Doc Sent check counted it, the lender pack
 * quietly dropped it. Run this AFTER the caller's own delete went through:
 *   - every *_path column of the loan holding the file is set to null;
 *   - rows "delete": the loan's rows holding it are deleted too;
 *     rows "keep": they stay, and a row still holding it keeps the file;
 *   - the file goes only when all that worked and it is in the loan's own folder.
 * `loanRow`: the loan's columns when the caller has them (saves a read).
 * Answers the column update's error (the file is kept then), else null.
 */
export async function unlinkLoanFile(
  db: SupabaseClient,
  appId: string,
  path: string,
  rows: "delete" | "keep",
  loanRow?: Record<string, unknown>,
): Promise<{ error: string | null }> {
  let app = loanRow;
  if (!app) {
    const { data, error } = await db.from("epc_applications").select(PATH_COLS)
      .eq("id", appId).maybeSingle<Record<string, unknown>>();
    if (error || !data) return { error: error?.message || "loan_not_found" };
    app = data;
  }
  const cols = LOAN_PATH_COLUMNS.filter((c) => app[c] === path);
  if (cols.length) {
    const { data, error } = await db.from("epc_applications")
      .update(Object.fromEntries(cols.map((c) => [c, null]))).eq("id", appId).select("id");
    if (error || !data?.length) return { error: error?.message || "not_updated" };
  }

  if (rows === "delete") {
    const { error } = await db.from("user_application_docs").delete()
      .eq("application_id", appId).eq("storage_path", path);
    if (error) { console.warn("[unlinkLoanFile] delete rows:", error.message); return { error: null }; }
  } else {
    const { data, error } = await db.from("user_application_docs").select("id")
      .eq("application_id", appId).eq("storage_path", path).limit(1);
    if (error || data?.length) return { error: null };
  }

  if (isOwnLoanPath(appId, path)) await deleteObject(path);
  return { error: null };
}

const EXT_OF: Record<string, string> = { "image/jpeg": "jpg", "application/pdf": "pdf" };
const DOC_EXT = /\.(jpe?g|png|webp|gif|heic|heif|bmp|tiff?|pdf)$/i;

/** `name` with the extension of the bytes actually stored. Every image is
 *  re-encoded to JPEG, but before 15/12/2026 the stored name kept ".png" /
 *  ".webp" — the name lenders saw in ZIPs and downloads. Other types, and an
 *  empty name, stay as they are. */
export function nameForMime(name: string, mime: string | null | undefined): string {
  const ext = mime ? EXT_OF[mime] : undefined;
  if (!name || !ext) return name;
  if ((ext === "jpg" ? /\.jpe?g$/i : /\.pdf$/i).test(name)) return name;
  return `${name.replace(DOC_EXT, "")}.${ext}`;
}

/** The type a stored file's first bytes show: %PDF, or a JPEG (FF D8 FF) — the
 *  only two kinds stored (images are re-encoded). null for anything else. Use
 *  it for a *_path column, which keeps no type, instead of guessing from the name. */
export function sniffMime(head: Uint8Array): "application/pdf" | "image/jpeg" | null {
  if (head.length >= 4 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return "application/pdf";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  return null;
}

/** sniffMime of a stored file — one ranged GCS read, no Supabase request; null when it can't be read. */
export async function storedFileMime(path: string): Promise<"application/pdf" | "image/jpeg" | null> {
  try { return sniffMime(await readHead(path, 4)); } catch { return null; }
}
