// Server-only: keep a loan's files reachable when the *_path columns that
// point at them are cleared (15/12/2026 — swap-roles and the team's chat "No
// co-applicant" nulled those columns and left the files with nothing pointing
// at them). Each path that no user_application_docs row holds yet is filed as
// an "other" row, so it shows under Other documents on the profile.
//
// Runs under the caller's SupabaseClient (its JWT, so RLS applies).

import type { SupabaseClient } from "@supabase/supabase-js";
import type { NewDocRow } from "@/lib/loan-docs-server";

/** A user_application_docs row (fresh id) for a file the Capital Craft team already stored. */
export function docRowFor(appId: string, category: string, path: string): NewDocRow & { id: string } {
  return {
    id: crypto.randomUUID(),
    application_id: appId,
    category,
    storage_path: path,
    file_name: path.split("/").pop() ?? null,
    mime_type: /\.pdf$/i.test(path) ? "application/pdf" : "image/jpeg",
    uploaded_by: "admin",
  };
}

/** Files each of `paths` as an "other" row unless a row of the loan already holds
 *  that file. Answers the new rows' ids, so a caller whose next write fails can
 *  take them back. One small read + one insert, and only when there is a path. */
export async function fileAsOtherRows(
  db: SupabaseClient,
  appId: string,
  paths: (string | null | undefined)[],
): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const want = Array.from(new Set(paths.filter((p): p is string => !!p)));
  if (!want.length) return { ok: true, ids: [] };
  const { data, error } = await db.from("user_application_docs")
    .select("storage_path").eq("application_id", appId).in("storage_path", want);
  if (error) return { ok: false, error: error.message };
  const held = new Set(((data ?? []) as { storage_path: string | null }[]).map((r) => r.storage_path));
  const rows = want.filter((p) => !held.has(p)).map((p) => docRowFor(appId, "other", p));
  if (!rows.length) return { ok: true, ids: [] };
  const { error: insErr } = await db.from("user_application_docs").insert(rows);
  if (insErr) return { ok: false, error: insErr.message };
  return { ok: true, ids: rows.map((r) => r.id) };
}
