"use client";

// Partner Portal · an EPC's own loan (Projects or Leads → Open loan, ?from=): the customer's
// details in the loan profile's 7 sections (components/view/loan-profile, the
// same the team sees), read-only, then the documents.

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import Card from "@/components/ui/Card";
import StatusBadge from "@/components/StatusBadge";
import { KV, SectionCard, StepBlock, type FieldRow } from "@/components/view/ViewKit";
import { loanProfileCards } from "@/components/view/loan-profile";
import { supabase } from "@/lib/supabase";
import { getDocumentUrl, openDocument } from "@/lib/storage";
import { fmtDate } from "@/lib/dates";
import { hasCoapp } from "@/lib/loan-doc-checklist";
import { appliedAmount, capacity, type AppRow } from "../_parts/rows";

type App = Record<string, any>;
type Doc = { id: string; category: string; storage_path: string; mime_type: string | null; file_name: string | null };

export default function LoanDetailPage() {
  return (
    <AuthGuard allow={["approved"]}>
      <Inner />
    </AuthGuard>
  );
}

function Inner() {
  const params = useParams<{ id: string }>();
  // Back to where it was opened from: Leads, else Projects.
  const back = useSearchParams().get("from") === "leads"
    ? { href: "/dashboard/leads", label: "← Back to Leads" }
    : { href: "/dashboard/projects", label: "← Back to Projects" };
  const [app, setApp] = useState<App | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  useEffect(() => {
    (async () => {
      const { data } = await supabase().from("epc_applications").select("*").eq("id", params.id).maybeSingle();
      setApp(data);
      const { data: d } = await supabase().from("user_application_docs")
        .select("id, category, storage_path, mime_type, file_name").eq("application_id", params.id);
      const rows = (d ?? []) as Doc[];
      setDocs(rows);
      const t: Record<string, string> = {};
      for (const row of rows) {
        if ((row.mime_type || "").startsWith("image/")) {
          const u = await getDocumentUrl(row.id);
          if (u) t[row.id] = u;
        }
      }
      setThumbs(t);
    })();
  }, [params.id]);

  if (!app) return null;
  const cards = loanProfileCards(app, { hasCoapp: hasCoapp(app), kw: capacity(app as AppRow) });
  // Every value in full (wrapped), so nothing is cut short on a phone.
  const kv = (r: FieldRow) => <KV key={r.k} k={r.k} v={r.v} copy={r.copy} wrap valueClass={r.valueClass} />;

  return (
    <main className="min-h-screen bg-bg-soft">
      <header className="border-b border-line bg-white">
        <div className="max-w-container mx-auto px-7 h-16 flex items-center justify-between">
          <a href="/dashboard" className="font-display font-bold text-[20px] grad-text">Capital Craft</a>
          <a href={back.href} className="text-[13px] text-text-muted hover:text-text">{back.label}</a>
        </div>
      </header>

      <section className="max-w-[920px] mx-auto px-5 sm:px-7 py-10 space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-[26px] sm:text-[30px] font-bold">{app.borrower_name || "Untitled"}</h1>
            <p className="text-text-mid mt-1">
              {appliedAmount(app as AppRow)} &middot; created {fmtDate(app.created_at)}
            </p>
          </div>
          <StatusBadge status={app.status} />
        </div>

        {/* Two cards side by side from md (equal height per row), the
            co-applicant across both with its two columns; one column on phones. */}
        <div className="grid gap-4 md:grid-cols-2">
          {cards.map((c) => (
            <div key={c.key} className={c.cols.length > 1 ? "grid md:col-span-2" : "grid"}>
              <SectionCard title={c.title} icon={c.icon} accent="navy">
                {c.cols.length > 1 ? (
                  <div className="grid gap-x-10 gap-y-5 md:grid-cols-2">
                    {c.cols.map((col) => <StepBlock key={col.title} title={col.title}>{col.rows.map(kv)}</StepBlock>)}
                  </div>
                ) : c.cols[0].rows.map(kv)}
              </SectionCard>
            </div>
          ))}
        </div>

        <Card className="p-6">
          <h3 className="font-display font-semibold text-[16px] mb-3">Documents</h3>
          {docs.length === 0 ? (
            <p className="text-[13px] text-text-muted">No documents uploaded.</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {docs.map((d) => (
                <li key={d.id} className="flex items-center gap-3 border border-line rounded-input bg-white px-3 py-2.5">
                  {thumbs[d.id] ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={thumbs[d.id]} alt="" className="w-10 h-10 object-cover rounded-md" />
                  ) : (
                    <div className="w-10 h-10 bg-bg-tint rounded-md grid place-items-center text-blue text-xs font-bold">PDF</div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] truncate">{d.file_name || d.category}</p>
                    <p className="text-[11px] text-text-muted">{d.category}</p>
                  </div>
                  <button onClick={() => void openDocument(d.id)} className="text-[12px] text-blue hover:underline">View</button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>
    </main>
  );
}
