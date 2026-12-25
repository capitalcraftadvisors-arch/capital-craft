// Credit Fair · the team's actions, one per request (POST
// /api/admin/loan-app/<id>/creditfair/<action>): the Send window's preview and
// its steps (create → coapp → bank → each document → ebill → consent), the box's
// Refresh, and the after-approval actions (DA confirmation, change offer,
// references). Each step is claimed first (never sent twice at once), called
// once, and its result saved, so the next Send runs only what isn't done.
//
// Refusals answer err(message, status); a Credit Fair answer (done / failed /
// skipped / unknown) is always 200 with the step and the row, so the window
// shows Credit Fair's own words. Create and DA are never repeated on their own:
// no clear answer leaves them "unknown" until the main admin clears them.
// Nothing here sets the loan's status, aborted_at or any Pendings field.
// Build contract: creditfair-api/stage3-5-spec.md section 6.

import { NextResponse, type NextRequest } from "next/server";
import { err, numOrNull, strOrNull } from "@/lib/api";
import { errText } from "@/lib/errors";
import { fmtDateIST, todayIST } from "@/lib/dates";
import { fmtRupees } from "@/lib/money";
import { hasCoapp } from "@/lib/loan-doc-checklist";
import { logLoanActivityServer } from "@/lib/loan-activity-server";
import { downloadBuffer, objectSize, readHead } from "@/lib/gcs";
import { CF_ENDPOINTS, CF_UPLOAD_TIMEOUT_MS, cfCreateOpts } from "@/lib/creditfair";
import { cfMissing } from "@/lib/creditfair-map";
import {
  cfApprovalChecked, cfApprovedLender, cfBankBody, cfCoApplicantBody, cfConsentBody, cfCreateCustomerBody, cfDaBase, cfDaBody, cfDaError,
  cfDaFormError, cfEbillBody, cfLenderDecided, cfOfferBody, cfPreviewSections, cfReferencesBody, cfReferencesError, cfUniqueCustomerId,
  type CfReference,
} from "@/lib/creditfair-requests";
import { cfDocFormat, cfDocInLoan, cfDocList, cfDocSkipReason, cfUploadBody, type CfDocItem } from "@/lib/creditfair-docs";
import { cfCreateOutcome, cfPlan, cfStepResult, type CfAppRow, type CfPreview, type CfStepResultInput } from "@/lib/creditfair-steps";
import {
  CF_PRODUCTS, cfDefaultOffer, cfLoanStatusOf, cfOfferProduct, cfOffersFor, cfProductId, cfProductOf, cfSummary, type CfOffer,
} from "@/lib/creditfair-events";
import {
  applyPending, callCf, cfContext, claimStep, epcApprovedForCf, needNumber, openRow, readCfLender, readEvents, readRow, rpcRow, saveStep,
  stepReply, type CfCtx,
} from "./context";
import { getOffersCached } from "./offers";

type Action = (req: NextRequest, appId: string) => Promise<NextResponse>;
type NumberedRow = CfAppRow & { application_no: string };

export const CF_EPC_NOT_APPROVED = "Credit Fair has not approved this EPC.";
export const CF_DOC_NOT_IN_LOAN = "This file isn't in this application's folder.";
export const CF_FILE_NOT_FOUND = "File not found.";
export const CF_NOT_APPROVED_LENDER = "Credit Fair isn't the approved lender of this application.";
const CANT_CLEAR = "This step can't be cleared.";

async function bodyOf(req: Request): Promise<Record<string, unknown>> {
  const b = await req.json().catch(() => null);
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
}

const activity = (ctx: CfCtx, detail: string) =>
  logLoanActivityServer(ctx.db, ctx.appId, "status_change", ctx.claims.business_id ?? null, { detail });

/** The loan's Credit Fair row once Create has given its number, else the refusal. */
async function numberedRow(ctx: CfCtx): Promise<NumberedRow | NextResponse> {
  const row = await readRow(ctx);
  return needNumber(row) ?? (row as NumberedRow);
}

type SendOpts = {
  /** Create / DA: no clear answer is "unknown" (blocks), not "failed". */
  once?: boolean;
  /** An after-approval action sent as often as asked; any other done step is never sent again. */
  again?: boolean;
  /** Update Application: a 000000 "use the name on the e-bill" is a failure. */
  coapp?: boolean;
  timeoutMs?: number;
  /** The call log's action, when not the endpoint key. */
  action?: string;
  /** Typed values kept out of the log and the step (reference names / phones). */
  redact?: readonly string[];
  /** Kept on the step record (how many references), never the values. */
  n?: number;
  /** Saved with a done step (the offer chosen). */
  fields?: Record<string, unknown>;
  /** The loan's activity line for a done step. */
  activity?: string | null;
};

/** One claimed step: the call, its result saved, the reply. */
async function sendAndSave(
  ctx: CfCtx, rowId: number, step: string, key: keyof typeof CF_ENDPOINTS, body: unknown, opts: SendOpts = {},
): Promise<NextResponse> {
  const call = await callCf(ctx, key, { body, timeoutMs: opts.timeoutMs, action: opts.action, redact: opts.redact });
  let result: CfStepResultInput = cfStepResult(call.res, call.thrown, { once: opts.once, coapp: opts.coapp });
  // The sign-in was refused, so the call never reached Credit Fair: safe to send again.
  if (result.state === "unknown" && call.notSent) result = { ...result, state: "failed" };
  const done = result.state === "done";
  const row = await saveStep(ctx, rowId, step, { ...result, ...(opts.n != null ? { n: opts.n } : {}) }, done ? opts.fields : {});
  if (done && opts.activity) await activity(ctx, opts.activity);
  return stepReply(step, row);
}

/** Claim, call, save: a step with nothing to check between the claim and the call. */
async function runStep(
  ctx: CfCtx, row: CfAppRow, step: string, key: keyof typeof CF_ENDPOINTS, body: unknown, opts: SendOpts = {},
): Promise<NextResponse> {
  const claimed = await claimStep(ctx, row.id, step, opts.once, opts.again);
  if (claimed instanceof Response) return claimed;
  if ("done" in claimed) return stepReply(step, claimed.done);
  return sendAndSave(ctx, claimed.id, step, key, body, opts);
}

const saveResult = async (ctx: CfCtx, rowId: number, step: string, state: "failed" | "skipped", text: string | null) =>
  stepReply(step, await saveStep(ctx, rowId, step, { state, code: null, text, http: null }));

// ── preview ─────────────────────────────────────────────────────────

// What stands in the way of one document, for the window (no write): a file
// outside the loan's folder, missing, over the size, or not a PDF / JPG / PNG.
// The send step checks again on the file itself, so a first bytes read that
// failed just now gives no note (never "File type not accepted" for a good file).
async function docNote(appId: string, item: CfDocItem): Promise<string | null> {
  const src = item.source;
  if (!cfDocInLoan(appId, src.path)) return CF_DOC_NOT_IN_LOAN;
  const mime = src.kind === "row" ? src.mime : null;
  const size = (src.kind === "row" ? src.size : null) ?? (await objectSize(src.path));
  if (size == null) return CF_FILE_NOT_FOUND;
  const bySize = cfDocSkipReason(size, undefined);
  if (bySize) return bySize;
  let format = cfDocFormat(null, mime);
  if (!format) {
    const head = await readHead(src.path, 8).then((b) => ({ b }), () => null);
    if (!head) return null;
    format = cfDocFormat(head.b, mime);
  }
  return cfDocSkipReason(size, format);
}

// Notes for the documents still to send, by plan key (doc:<ref>).
async function docNotes(appId: string, items: readonly CfDocItem[], row: CfAppRow | null): Promise<Record<string, string>> {
  const notes: Record<string, string> = {};
  await Promise.all(items.map(async (item) => {
    const key = `doc:${item.ref}`;
    const state = row?.steps?.[key]?.state;
    if (state === "done" || state === "skipped") return;
    const note = await docNote(appId, item);
    if (note) notes[key] = note;
  }));
  return notes;
}

const preview: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { docs: true });
  if (ctx instanceof Response) return ctx;
  const { loan } = ctx;
  const [row, epcApproved, lender] = await Promise.all([readRow(ctx), epcApprovedForCf(ctx), readCfLender(ctx)]);
  const created = !!row?.application_no;
  const items = cfDocList(loan, ctx.docs, { epcName: ctx.epcName });
  const [notes, offersRead] = await Promise.all([
    docNotes(appId, items, row),
    created ? Promise.resolve({ offers: [] as CfOffer[], error: null }) : getOffersCached(ctx),
  ]);

  const missing = cfMissing(loan).map(({ key, label, who }) => ({ key, label, who }));
  const problems: string[] = [];
  if (loan.aborted_at) problems.push("This application is aborted.");
  if (!epcApproved) problems.push(CF_EPC_NOT_APPROVED);
  // Decided by Credit Fair already (the email flow): no new application goes.
  const decided = created ? null : cfLenderDecided(lender);
  if (decided) problems.push(decided);
  if (!created && !missing.length) {
    // The loan's details only: the offer is picked in the window (1 stands in for it).
    const built = cfCreateCustomerBody(loan, { offerId: 1, uniqueCustomerId: cfUniqueCustomerId(loan), productName: null, ...cfCreateOpts() });
    problems.push(...built.problems);
  }

  // Credit Fair's offers of this loan's product (or the product's own when Credit Fair gave none).
  const offerList = created ? [] : cfOffersFor(offersRead.offers, loan.plant_use_type);
  const reply: CfPreview = {
    ok: true,
    env: ctx.cfg.env,
    epcApproved,
    row,
    missing,
    problems,
    sections: cfPreviewSections(loan),
    plan: cfPlan(loan, items, row?.steps, notes),
    offers: offerList,
    offersError: offerList.length ? null : offersRead.error,
    offerId: row?.offer_id ?? cfDefaultOffer(offerList, loan.selected_tenure_years),
  };
  return NextResponse.json(reply);
};

// ── the Send steps ──────────────────────────────────────────────────

const create: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { send: true });
  if (ctx instanceof Response) return ctx;
  const b = await bodyOf(req);
  const offerId = String(b.offerId ?? "").trim();
  if (!/^\d{1,12}$/.test(offerId)) return err("Pick an offer.", 400);
  const offerProduct = cfOfferProduct(offerId);
  const loanProduct = cfProductOf(ctx.loan.plant_use_type);
  if (offerProduct && loanProduct && offerProduct !== loanProduct) return err(`This offer is for ${CF_PRODUCTS[offerProduct].label}.`, 400);
  if (cfMissing(ctx.loan).length) return err("Fill the Credit Fair details first.", 400);
  const [epcApproved, lender] = await Promise.all([epcApprovedForCf(ctx), readCfLender(ctx)]);
  if (!epcApproved) return err(CF_EPC_NOT_APPROVED, 403);
  // Decided by Credit Fair already (the email flow) and never made here: no new application goes.
  const decided = cfLenderDecided(lender);
  if (decided && !(await readRow(ctx))?.application_no) return err(decided, 409);
  const uniqueCustomerId = cfUniqueCustomerId(ctx.loan);
  const built = cfCreateCustomerBody(ctx.loan, {
    offerId: Number(offerId), uniqueCustomerId, productName: cfProductId(offerId, ctx.loan.plant_use_type), ...cfCreateOpts(),
  });
  if (built.problems.length) return err(built.problems[0], 400);

  const opened = await openRow(ctx);
  const claimed = await claimStep(ctx, opened.id, "create", true);
  if (claimed instanceof Response) return claimed;
  if ("done" in claimed) {
    // Credit Fair's number is on file (a Credit Fair update named this loan) while the step
    // still reads otherwise: mark it done, so the window goes on with the next steps.
    const made = claimed.done;
    if (made.application_no && made.steps.create?.state !== "done") {
      return stepReply("create", await saveStep(ctx, made.id, "create", { state: "done", code: null, text: null, http: null }));
    }
    return stepReply("create", made);
  }

  const call = await callCf(ctx, "createCustomer", { body: built.body });
  const out = cfCreateOutcome(call.res, call.thrown);
  if (out.kind === "created") {
    let row: CfAppRow;
    try {
      row = await saveStep(ctx, claimed.id, "create", { state: "done", code: out.code, text: out.text, http: call.res?.httpStatus ?? null }, {
        application_no: out.applicationNo, cif: out.cif, coif: out.coif, offer_id: offerId, unique_customer_id: uniqueCustomerId,
      });
    } catch (e) {
      // Made at Credit Fair but not saved here: the step stays "sending", so no
      // second Create goes; Credit Fair's number is kept in this reply and the log.
      console.error("[creditfair] create: application", out.applicationNo, "not saved:", errText(e));
      return err(`Credit Fair made application ${out.applicationNo}, but it was not saved here.`, 500);
    }
    await activity(ctx, `Sent to Credit Fair · ${out.applicationNo}`);
    return stepReply("create", await applyPending(ctx, row));
  }
  const result: CfStepResultInput = out.kind === "refused"
    ? { state: "failed", code: out.code, text: out.text, http: out.http }
    // The sign-in was refused, so nothing reached Credit Fair: the team may send again.
    : { state: call.notSent ? "failed" : "unknown", code: null, text: out.text, http: out.http };
  return stepReply("create", await saveStep(ctx, claimed.id, "create", result));
};

const coapp: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { send: true });
  if (ctx instanceof Response) return ctx;
  const again = (await bodyOf(req)).again === true;
  const row = await numberedRow(ctx);
  if (row instanceof Response) return row;
  if (!hasCoapp(ctx.loan)) return err("This loan has no co-applicant.", 400);
  if (cfMissing(ctx.loan).some((f) => f.who === "coapp")) return err("Fill the co-applicant's Credit Fair details first.", 400);
  const built = cfCoApplicantBody(ctx.loan, row.application_no);
  if (built.problems.length) return err(built.problems[0], 400);
  return runStep(ctx, row, "coapp", "updateApplication", built.body, {
    coapp: true,
    again,
    activity: again ? "Co-applicant sent to Credit Fair" : null,
  });
};

const bank: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { send: true });
  if (ctx instanceof Response) return ctx;
  const row = await numberedRow(ctx);
  if (row instanceof Response) return row;
  const cif = Number(row.cif);
  if (row.cif == null || !Number.isFinite(cif)) return saveResult(ctx, row.id, "bank", "failed", "Credit Fair's customer number (CIF) is missing.");
  const built = cfBankBody(ctx.loan, cif);
  if (built.problems.length) return err(built.problems[0], 400);
  return runStep(ctx, row, "bank", "bankDetails", built.body);
};

const document: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { docs: true, send: true });
  if (ctx instanceof Response) return ctx;
  const ref = strOrNull((await bodyOf(req)).ref);
  const row = await numberedRow(ctx);
  if (row instanceof Response) return row;
  const item = ref ? cfDocList(ctx.loan, ctx.docs, { epcName: ctx.epcName }).find((i) => i.ref === ref) : undefined;
  if (!item) return err("This document is no longer on the file.", 404);
  const src = item.source;

  const step = `doc:${item.ref}`;
  const claimed = await claimStep(ctx, row.id, step);
  if (claimed instanceof Response) return claimed;
  if ("done" in claimed) return stepReply(step, claimed.done);
  // A file outside this loan's folder is never read; it is skipped (the window shows why),
  // so the rest of the Send still goes.
  if (!cfDocInLoan(appId, src.path)) return saveResult(ctx, claimed.id, step, "skipped", CF_DOC_NOT_IN_LOAN);

  // The size before reading the file (Cloud Run memory), then the file's own bytes.
  const mime = src.kind === "row" ? src.mime : null;
  const known = (src.kind === "row" ? src.size : null) ?? (await objectSize(src.path));
  const bySize = cfDocSkipReason(known, undefined);
  if (bySize) return saveResult(ctx, claimed.id, step, "skipped", bySize);
  let buf: Buffer;
  try {
    buf = await downloadBuffer(src.path);
  } catch {
    return saveResult(ctx, claimed.id, step, "failed", CF_FILE_NOT_FOUND);
  }
  const format = cfDocFormat(buf.subarray(0, 8), mime);
  const skip = cfDocSkipReason(buf.length, format);
  if (skip || !format) return saveResult(ctx, claimed.id, step, "skipped", skip ?? "File type not accepted");

  const body = cfUploadBody(item, row.application_no, format, buf.toString("base64"));
  return sendAndSave(ctx, claimed.id, step, "uploadDocument", body, {
    timeoutMs: CF_UPLOAD_TIMEOUT_MS,
    action: `uploadDocument:${item.docName}`,
  });
};

const ebill: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { send: true });
  if (ctx instanceof Response) return ctx;
  const row = await numberedRow(ctx);
  if (row instanceof Response) return row;
  const built = cfEbillBody(ctx.loan, row.application_no);
  if (!built) return saveResult(ctx, row.id, "ebill", "skipped", null);
  if (built.problems.length) return err(built.problems[0], 400);
  return runStep(ctx, row, "ebill", "saveElectricityBill", built.body);
};

const consent: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { send: true });
  if (ctx instanceof Response) return ctx;
  const row = await numberedRow(ctx);
  if (row instanceof Response) return row;
  if (!ctx.loan.consent_at) return err("The customer's consent is not on file.", 400);
  const built = cfConsentBody(ctx.loan, row.application_no, row.cif == null ? null : Number(row.cif));
  if (built.problems.length) return err(built.problems[0], 400);
  return runStep(ctx, row, "consent", "saveConsent", built.body);
};

// ── the Credit Fair box ─────────────────────────────────────────────

const refresh: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId);
  if (ctx instanceof Response) return ctx;
  const row = await numberedRow(ctx);
  if (row instanceof Response) return row;
  const { res, thrown } = await callCf(ctx, "fetchLoanStatus", { query: { applicationNo: row.application_no } });
  if (!res?.ok) return err(res?.returnText ?? thrown ?? "Credit Fair did not answer.", 502);
  const status = cfLoanStatusOf(res.data);
  const saved = await rpcRow(ctx, "creditfair_save_refresh", { p_id: row.id, p_status: status.status, p_links: status.links });
  if (!saved.ok) throw new Error(saved.error);
  return NextResponse.json({ ok: true, row: await applyPending(ctx, saved.row), status });
};

const offers: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId);
  if (ctx instanceof Response) return ctx;
  const read = await getOffersCached(ctx, { fresh: (await bodyOf(req)).fresh === true });
  const list = cfOffersFor(read.offers, ctx.loan.plant_use_type);
  if (!list.length) return err(read.error ?? "Credit Fair has no offers for us yet.", 502);
  return NextResponse.json({ ok: true, offers: list });
};

// ── after approval ──────────────────────────────────────────────────

const offer: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { send: true });
  if (ctx instanceof Response) return ctx;
  const offerId = String((await bodyOf(req)).offerId ?? "").trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(offerId)) return err("Pick an offer.", 400);
  const row = await numberedRow(ctx);
  if (row instanceof Response) return row;
  return runStep(ctx, row, "offer", "updateTableOfOffers", cfOfferBody(row.application_no, offerId), {
    again: true,
    fields: { offer_id: offerId },
    activity: "Credit Fair offer changed",
  });
};

const daSent = (at: string | null | undefined) => err(`The DA confirmation was sent on ${fmtDateIST(at)}.`, 409);

const da: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { send: true });
  if (ctx instanceof Response) return ctx;
  const b = await bodyOf(req);
  const row = await numberedRow(ctx);
  if (row instanceof Response) return row;
  const { loan } = ctx;
  if (!cfApprovalChecked(loan)) return err("The approval details need the admin's check first.", 409);
  if (row.steps.da?.state === "done") return daSent(row.steps.da.at);
  // Only for the lender the team approved: another lender's approval never sends Credit Fair a DA.
  if (!cfApprovedLender(loan, await readCfLender(ctx))) return err(CF_NOT_APPROVED_LENDER, 409);

  const amount = numOrNull(b.amount);
  const approverName = strOrNull(b.approverName) ?? "";
  const approverDesignation = strOrNull(b.approverDesignation) ?? "";
  const approvedDate = strOrNull(b.approvedDate) ?? "";
  // The DA pop-up's own checks (lib), so the team sees the same words either way.
  const formBad = cfDaFormError({ name: approverName, designation: approverDesignation, date: approvedDate }, todayIST());
  if (formBad) return err(formBad, 400);

  // The sanctioned amount the admin checked, never above Credit Fair's own newest amount (their updates, a soft approval's too).
  const events = (await readEvents(ctx, row)).sort((x, y) => x.id - y.id);
  const base = cfDaBase(loan.sanctioned_amount, cfSummary(row, events).limitAmount);
  const bad = cfDaError(amount ?? 0, base);
  if (bad) return err(bad, 400);
  const whole = Math.round(amount ?? 0);

  const claimed = await claimStep(ctx, row.id, "da", true);
  if (claimed instanceof Response) return claimed;
  if ("done" in claimed) return daSent(claimed.done.steps.da?.at);
  return sendAndSave(ctx, claimed.id, "da", "sendDaConfirmation",
    cfDaBody({ applicationNo: row.application_no, amount: whole, approverName, approverDesignation, approvedDate }), {
      once: true,
      activity: `DA confirmation sent to Credit Fair · ${fmtRupees(whole)}`,
    });
};

// The typed references, cleaned: names / relations trimmed, the mobile as 10 digits.
function referencesOf(v: unknown): CfReference[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 10).map((r) => {
    const o = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
    const digits = String(o.phone ?? "").replace(/\D/g, "");
    return {
      name: String(o.name ?? "").replace(/\s+/g, " ").trim(),
      phone: digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits,
      relation: String(o.relation ?? "").replace(/\s+/g, " ").trim(),
    };
  });
}

const references: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { send: true });
  if (ctx instanceof Response) return ctx;
  const refs = referencesOf((await bodyOf(req)).references);
  const bad = cfReferencesError(refs);
  if (bad) return err(bad, 400);
  const row = await numberedRow(ctx);
  if (row instanceof Response) return row;
  // The names and phones go to Credit Fair only: never logged, never kept (the step keeps the count).
  return runStep(ctx, row, "refs", "addReference", cfReferencesBody(row.application_no, refs), {
    again: true,
    n: refs.length,
    redact: refs.flatMap((r) => [r.name, r.phone]),
    activity: "References sent to Credit Fair",
  });
};

/** The main admin clears a Create / DA that got no clear answer, after checking with Credit Fair. */
const clear: Action = async (req, appId) => {
  const ctx = await cfContext(req, appId, { mainAdmin: true });
  if (ctx instanceof Response) return ctx;
  const step = (await bodyOf(req)).step;
  if (step !== "create" && step !== "da") return err(CANT_CLEAR, 400);
  const row = await readRow(ctx);
  if (!row) return err(CANT_CLEAR, 409);
  const r = await rpcRow(ctx, "creditfair_clear_step", { p_id: row.id, p_step: step });
  if (!r.ok) return err(CANT_CLEAR, 409);
  await activity(ctx, "Credit Fair step cleared");
  return NextResponse.json({ ok: true, row: r.row });
};

export const ACTIONS: Record<string, Action> = {
  preview, create, coapp, bank, document, ebill, consent, refresh, offers, offer, da, references, clear,
};
