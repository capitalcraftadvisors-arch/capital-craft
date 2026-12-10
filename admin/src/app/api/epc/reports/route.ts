// GET /api/epc/reports?type=leads|quotes|invoices|projects|loans&months=3|6|12|all
//
// Business Reports (Partner Portal, Ultra plan): one Excel of the EPC's own rows
// for the period — the same period as the insights pages (the last N calendar
// months, IST; "all" = everything). Runs with the caller's token, so RLS decides
// the rows (a Sales login gets its own leads / projects). One read per download.

import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { err, dbAs, requireLogin } from "@/lib/api";
import { fmtDate, todayIST } from "@/lib/dates";
import { errText } from "@/lib/errors";
import { NAVY, sheetHeader, type SheetCol } from "@/lib/excel-sheet";
import { LEAD_STATUS_LABEL, LEAD_SOURCE_LABEL, type LeadSource, type LeadStatus } from "@/lib/leads";
import { QUOTE_STATUS_LABEL, type QuoteStatus } from "@/lib/quotes";
import { STAGE_LABEL, PAYMENT_LABEL, type PaymentMode, type ProjectStage } from "@/lib/projects";
import { OUTCOME_LABEL, lenderOutcome } from "@/lib/loan-status";
import { DEFAULT_LOAN_LENDERS, lenderLabelIn } from "@/lib/loan-lenders";
import { ALL_FREE } from "@/lib/plan-free";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, any>;
type Kind = "leads" | "quotes" | "invoices" | "projects" | "loans";
const KINDS: Kind[] = ["leads", "quotes", "invoices", "projects", "loans"];
const TITLE: Record<Kind, string> = {
  leads: "Leads", quotes: "Quotations", invoices: "Invoices", projects: "Projects and payments", loans: "Loan applications",
};
// ₹ with Indian grouping (lakh / crore) — as the team's loan reports.
const RUPEE_FMT = '[>=10000000]"₹"##\\,##\\,##\\,##0;[>=100000]"₹"##\\,##\\,##0;"₹"##,##0';

const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const day = (d: string | null | undefined) => (d ? fmtDate(d) : "");

/** The period's first day (IST) — the 1st of the month N−1 months back; null = all time. */
function sinceOf(months: string | null): string | null {
  const m = Number(months);
  if (!months || months === "all" || ![3, 6, 12].includes(m)) return null;
  const [y, mo] = todayIST().split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 - (m - 1), 1));
  return d.toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireLogin(req);
    if (auth instanceof NextResponse) return auth;
    if (auth.claims.business_type === "admin") return err("epc_only", 403);
    const kind = req.nextUrl.searchParams.get("type") as Kind;
    if (!KINDS.includes(kind)) return err("bad_type");
    const months = req.nextUrl.searchParams.get("months");
    const since = sinceOf(months);
    const sinceTs = since ? `${since}T00:00:00+05:30` : null;
    const db = dbAs(auth.token);

    // Ultra only (as the insights pages); every EPC in the free period (lib/plan-free).
    if (!ALL_FREE) {
      const { data: sub } = await db.from("epc_subscriptions").select("plan").maybeSingle();
      if ((sub as { plan?: string } | null)?.plan !== "ultra") return err("Business Reports are on the Ultra plan.", 403);
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(TITLE[kind]);
    const period = since ? `from ${fmtDate(since)}` : "all time";
    const title = `${TITLE[kind]} — ${period} (as on ${fmtDate(todayIST())})`;
    let cols: SheetCol[] = [];
    let rows: (string | number | null)[][] = [];
    let money: number[] = []; // 1-based columns shown as ₹

    if (kind === "leads") {
      let q = db.from("epc_leads").select("name, mobile, city, kw, project_cost, status, source, referred_by, follow_up_at, created_at, owner:owner_member_id(name)")
        .order("created_at", { ascending: false });
      if (sinceTs) q = q.gte("created_at", sinceTs);
      const { data, error } = await q;
      if (error) return err(error.message, 500);
      cols = [
        { label: "Name", width: 26 }, { label: "Mobile", width: 14 }, { label: "City", width: 16 }, { label: "kW", width: 8 },
        { label: "Project cost", width: 15 }, { label: "Status", width: 12 }, { label: "Source", width: 13 }, { label: "Referred by", width: 18 },
        { label: "Owner", width: 18 }, { label: "Follow-up", width: 12 }, { label: "Added on", width: 12 },
      ];
      money = [5];
      rows = ((data ?? []) as Row[]).map((r) => [
        r.name, r.mobile ?? "", r.city ?? "", num(r.kw), num(r.project_cost),
        LEAD_STATUS_LABEL[r.status as LeadStatus] ?? r.status, r.source ? LEAD_SOURCE_LABEL[r.source as LeadSource] ?? r.source : "",
        r.referred_by ?? "", r.owner?.name ?? "", day(r.follow_up_at), day(r.created_at),
      ]);
    } else if (kind === "quotes") {
      let q = db.from("epc_quotes").select("quote_no, quote_date, customer_name, customer_mobile, segment, kw, total, net, status, valid_till")
        .order("quote_date", { ascending: false });
      if (since) q = q.gte("quote_date", since);
      const { data, error } = await q;
      if (error) return err(error.message, 500);
      cols = [
        { label: "Quotation no.", width: 14 }, { label: "Date", width: 12 }, { label: "Customer", width: 26 }, { label: "Mobile", width: 14 },
        { label: "Segment", width: 13 }, { label: "kW", width: 8 }, { label: "Total", width: 15 }, { label: "Net after subsidy", width: 16 },
        { label: "Status", width: 12 }, { label: "Valid till", width: 12 },
      ];
      money = [7, 8];
      rows = ((data ?? []) as Row[]).map((r) => [
        r.quote_no, day(r.quote_date), r.customer_name, r.customer_mobile ?? "", r.segment === "commercial" ? "Commercial" : "Residential",
        num(r.kw), num(r.total), num(r.net), QUOTE_STATUS_LABEL[r.status as QuoteStatus] ?? r.status, day(r.valid_till),
      ]);
    } else if (kind === "invoices") {
      let q = db.from("epc_invoices").select("invoice_no, invoice_date, customer_name, customer_gstin, place_of_supply, kw, taxable, cgst, sgst, igst, total, status, due_date")
        .order("invoice_date", { ascending: false });
      if (since) q = q.gte("invoice_date", since);
      const { data, error } = await q;
      if (error) return err(error.message, 500);
      cols = [
        { label: "Invoice no.", width: 18 }, { label: "Date", width: 12 }, { label: "Customer", width: 26 }, { label: "GSTIN", width: 18 },
        { label: "Place of supply", width: 16 }, { label: "kW", width: 8 }, { label: "Taxable", width: 14 }, { label: "CGST", width: 12 },
        { label: "SGST", width: 12 }, { label: "IGST", width: 12 }, { label: "Total", width: 15 }, { label: "Status", width: 11 }, { label: "Due date", width: 12 },
      ];
      money = [7, 8, 9, 10, 11];
      rows = ((data ?? []) as Row[]).map((r) => [
        r.invoice_no, day(r.invoice_date), r.customer_name, r.customer_gstin ?? "", r.place_of_supply ?? "", num(r.kw),
        num(r.taxable), num(r.cgst), num(r.sgst), num(r.igst), num(r.total), r.status === "cancelled" ? "Cancelled" : "Issued", day(r.due_date),
      ]);
    } else if (kind === "projects") {
      let q = db.from("epc_projects").select("id, customer_name, mobile, city, kw, payment_mode, stage, created_at, finance:epc_project_finance(project_cost, payment_due_on), payments:epc_project_payments(amount, source)")
        .order("created_at", { ascending: false });
      if (sinceTs) q = q.gte("created_at", sinceTs);
      const { data, error } = await q;
      if (error) return err(error.message, 500);
      cols = [
        { label: "Customer", width: 26 }, { label: "Mobile", width: 14 }, { label: "City", width: 16 }, { label: "kW", width: 8 },
        { label: "Payment mode", width: 13 }, { label: "Stage", width: 20 }, { label: "Project cost", width: 15 },
        { label: "Received", width: 15, pair: ["From customer", "From lender"] }, { label: "Outstanding", width: 15 },
        { label: "Payment due", width: 12 }, { label: "Added on", width: 12 },
      ];
      money = [7, 8, 9, 10];
      rows = ((data ?? []) as Row[]).map((r) => {
        const f = (Array.isArray(r.finance) ? r.finance[0] : r.finance) as Row | null;
        const pays = (r.payments ?? []) as Row[];
        const paid = (s: string) => pays.filter((p) => p.source === s).reduce((a, p) => a + (num(p.amount) ?? 0), 0);
        const cost = num(f?.project_cost);
        const got = paid("customer") + paid("lender");
        return [
          r.customer_name, r.mobile ?? "", r.city ?? "", num(r.kw), PAYMENT_LABEL[r.payment_mode as PaymentMode] ?? r.payment_mode,
          STAGE_LABEL[r.stage as ProjectStage] ?? r.stage, cost, paid("customer") || null, paid("lender") || null,
          cost != null ? Math.max(cost - got, 0) : null, day(f?.payment_due_on), day(r.created_at),
        ];
      });
    } else {
      let q = db.from("epc_applications").select("loan_display_id, aadhaar_name, borrower_name, status, total_project_cost, loan_amount_required, loan_amount, approved_lender, sanctioned_amount, first_disbursement_amount, second_disbursement_amount, submitted_at, approved_at, created_at")
        .neq("status", "draft").order("created_at", { ascending: false });
      if (sinceTs) q = q.gte("created_at", sinceTs);
      const { data, error } = await q;
      if (error) return err(error.message, 500);
      cols = [
        { label: "Loan ID", width: 18 }, { label: "Borrower", width: 26 }, { label: "Status", width: 20 }, { label: "Project cost", width: 15 },
        { label: "Loan applied", width: 15 }, { label: "Lender", width: 14 }, { label: "Sanctioned", width: 15 }, { label: "Disbursed", width: 15 },
        { label: "Submitted on", width: 13 }, { label: "Approved on", width: 13 },
      ];
      money = [4, 5, 7, 8];
      rows = ((data ?? []) as Row[]).map((r) => {
        const out = lenderOutcome(r.status);
        const disbursed = (num(r.first_disbursement_amount) ?? 0) + (num(r.second_disbursement_amount) ?? 0);
        return [
          r.loan_display_id ?? "", r.aadhaar_name || r.borrower_name || "", OUTCOME_LABEL[out], num(r.total_project_cost),
          num(r.loan_amount_required) ?? num(r.loan_amount), out === "approved" && r.approved_lender ? lenderLabelIn(DEFAULT_LOAN_LENDERS, r.approved_lender) : "",
          out === "approved" ? num(r.sanctioned_amount) : null, disbursed || null, day(r.submitted_at ?? r.created_at), out === "approved" ? day(r.approved_at) : "",
        ];
      });
    }

    sheetHeader(ws, title, cols, NAVY);
    for (const r of rows) ws.addRow(r);
    for (const c of money) ws.getColumn(c).numFmt = RUPEE_FMT;
    if (!rows.length) ws.addRow(["Nothing in this period."]).font = { italic: true, color: { argb: "FF6B8294" } };

    const buf = await wb.xlsx.writeBuffer();
    const file = `${TITLE[kind].replace(/\s+/g, "-")}-${todayIST()}.xlsx`;
    return new NextResponse(buf as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${file}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return err(errText(e), 500);
  }
}
