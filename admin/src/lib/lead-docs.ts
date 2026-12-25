// A lead's files (epc_lead_documents, 0171): its electricity bill, meter photo and
// geo-tagged rooftop photo, one of each: a new upload replaces the older one (/api/upload).
// Read once when the lead opens; each opens in a new tab (a 1-hour link). RLS follows the
// lead: whoever sees it sees its files, whoever may change it adds or deletes them.

import { supabase } from "./supabase";
import { authHeaders } from "./auth";
import { deleteDocument, openDocument } from "./storage";

export type LeadDocCategory = "electricity_bill" | "meter_photo" | "rooftop_photo";
const PHOTO = "image/jpeg,image/png,image/webp";
export const LEAD_DOCS: { key: LeadDocCategory; label: string; accept: string }[] = [
  { key: "electricity_bill", label: "Electricity bill", accept: `application/pdf,${PHOTO}` },
  { key: "meter_photo", label: "Meter photo", accept: PHOTO },
  { key: "rooftop_photo", label: "Geo-tagged rooftop photo", accept: PHOTO },
];
export const isLeadDocCategory = (c: string): c is LeadDocCategory => LEAD_DOCS.some((x) => x.key === c);

export type LeadDoc = { id: string; category: LeadDocCategory; file_name: string | null };

/** The lead's files, one per kind (the newest, should an older one still be there). */
export async function fetchLeadDocs(leadId: string): Promise<LeadDoc[]> {
  const { data, error } = await supabase().from("epc_lead_documents")
    .select("id, category, file_name").eq("lead_id", leadId).order("created_at", { ascending: false });
  if (error) throw new Error("Couldn't load the lead's files.");
  const seen = new Set<string>();
  return ((data ?? []) as LeadDoc[]).filter((d) => !seen.has(d.category) && !!seen.add(d.category));
}

/** Uploads the file as the lead's `category`, in place of the one it had. */
export async function uploadLeadDoc(leadId: string, category: LeadDocCategory, file: File): Promise<LeadDoc> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("table", "epc_lead_documents");
  fd.append("category", category);
  fd.append("lead_id", leadId);
  const r = await fetch("/api/upload", { method: "POST", headers: authHeaders(), body: fd });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j?.ok) {
    throw new Error(j?.error === "unsupported_file_type" ? "Choose a PDF or a photo (JPG or PNG)." : j?.error || "Couldn't upload the file.");
  }
  return { id: String(j.id), category, file_name: file.name };
}

export const openLeadDoc = (id: string) => openDocument(id, { in: "lead" });

export async function removeLeadDoc(id: string): Promise<void> {
  if (!(await deleteDocument(id, { in: "lead" }))) throw new Error("Couldn't delete the file.");
}
