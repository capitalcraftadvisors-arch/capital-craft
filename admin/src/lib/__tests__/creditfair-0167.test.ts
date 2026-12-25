import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cfDocRefForPath } from "../creditfair-docs";
import { CF_LINK_LABEL, CF_NACH_RANK, CF_STATUS_RANK, CF_VKYC_RANK } from "../creditfair-events";
import { CF_ACTION_OF, CF_SENDING_STALE_MS } from "../creditfair-steps";

const migration = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../../../backend/supabase/migrations/${name}`, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const sql = migration("0167_creditfair_send_events.sql");
// The statements only (the header's rollback and the notes left out).
const statements = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

// One function's text, from "create or replace function public.<name>(" to the end of its body.
function fnText(src: string, name: string): string {
  const start = src.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
  if (start < 0) throw new Error(`no function ${name}`);
  const end = src.indexOf("$$;", src.indexOf("$$", start) + 2);
  return src.slice(start, end + 3);
}

// The "when '<status>' then <n>" pairs of a rank function.
const ranksOf = (name: string, src = sql) =>
  Object.fromEntries([...fnText(src, name).matchAll(/when '([^']+)' then (\d+)/g)].map((m) => [m[1], Number(m[2])]));

// A function's parameters, "name type" each, without defaults.
const paramsOf = (src: string, name: string) => {
  const t = fnText(src, name);
  const open = t.indexOf("(");
  return t.slice(open + 1, t.indexOf(")", open)).split(",").map((p) => p.trim().replace(/\s+/g, " ").replace(/ default .*$/, ""));
};

const INTERNAL = [
  "creditfair_find_app", "creditfair_tick", "creditfair_apply_event", "creditfair_auto_apply_on", "creditfair_signature_ok", "creditfair_applications_guard",
];
const TEAM = ["creditfair_open", "creditfair_claim_step", "creditfair_save_step", "creditfair_clear_step", "creditfair_save_refresh", "creditfair_apply_pending"];
const HELPERS = ["creditfair_status_rank", "creditfair_nach_rank", "creditfair_vkyc_rank", "creditfair_clean_links"];

// Every "grant execute on function ... to <who>;" statement, with the functions it names.
const grants = [...sql.matchAll(/grant execute on function ([\s\S]*?) to ([a-z, ]+);/g)].map((m) => ({ fns: m[1], to: m[2].split(",").map((s) => s.trim()) }));
const grantedTo = (fn: string) => grants.filter((g) => g.fns.includes(`public.${fn}(`)).flatMap((g) => g.to);
const revokedFrom = (fn: string) =>
  [...sql.matchAll(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\)\\s+from ([a-z, ]+);`, "g"))].flatMap((m) => m[1].split(",").map((s) => s.trim()));

describe("0167 and lib/creditfair-events agree", () => {
  it("has the same status, NACH and VKYC ranks", () => {
    // 0170 re-made the status rank with Credit Fair's later statuses.
    expect(ranksOf("creditfair_status_rank", migration("0170_creditfair_more_statuses.sql"))).toEqual(CF_STATUS_RANK);
    expect(ranksOf("creditfair_nach_rank")).toEqual(CF_NACH_RANK);
    expect(ranksOf("creditfair_vkyc_rank")).toEqual(CF_VKYC_RANK);
  });

  it("keeps the same link keys", () => {
    const m = /t\.k in \(([^)]+)\)/.exec(fnText(sql, "creditfair_clean_links"));
    expect(m?.[1].split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual(Object.keys(CF_LINK_LABEL));
    expect(fnText(sql, "creditfair_clean_links")).toContain("length(btrim(t.v)) <= 2000");
  });
});

describe("0167 webhook function", () => {
  it("keeps 0165's 9 parameters (the deployed route is unchanged)", () => {
    const old = migration("0165_creditfair_foundation.sql");
    expect(paramsOf(sql, "creditfair_save_webhook")).toEqual(paramsOf(old, "creditfair_save_webhook"));
    expect(paramsOf(sql, "creditfair_save_webhook")).toHaveLength(9);
    expect(sql).toContain("create or replace function public.creditfair_save_webhook(");
    expect(statements).not.toMatch(/drop function/i);   // replaced in place, so its grants stay
  });

  it("is still the anon key's, keyed by the URL token", () => {
    expect(grantedTo("creditfair_save_webhook").sort()).toEqual(["anon", "authenticated"]);
    expect(fnText(sql, "creditfair_save_webhook")).toContain("creditfair_webhook_keys");
  });
});

describe("0167 switches", () => {
  it("applies nothing automatically until the user turns it on, with the signature required", () => {
    expect(sql).toMatch(/auto_apply\s+boolean not null default false/);
    expect(sql).toMatch(/require_signature boolean not null default true/);
  });

  it("checks no signature yet (the stub answers null)", () => {
    expect(fnText(sql, "creditfair_signature_ok")).toMatch(/\$\$\s*select null::boolean\s*\$\$/);
  });

  it("never changes a loan's status, decision or Pendings", () => {
    expect(statements).not.toMatch(/update\s+(public\.)?epc_applications/i);
    expect(statements).not.toMatch(/update\s+(public\.)?loan_application_lenders/i);
    expect(statements).not.toMatch(/aborted_at/i);
  });
});

describe("0167 grants", () => {
  it("keeps the internal functions from anon and authenticated", () => {
    for (const fn of INTERNAL) {
      expect(revokedFrom(fn)).toEqual(["public", "anon", "authenticated"]);
      expect(grantedTo(fn)).toEqual([]);
    }
  });

  it("gives the team functions and the helpers to authenticated only", () => {
    for (const fn of [...TEAM, ...HELPERS]) {
      expect(revokedFrom(fn)).toEqual(["public", "anon"]);
      expect(grantedTo(fn)).toEqual(["authenticated"]);
    }
  });

  it("says who may run every function it makes", () => {
    const made = [...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((m) => m[1]);
    expect(new Set(made)).toEqual(new Set([...INTERNAL, ...TEAM, ...HELPERS, "creditfair_save_webhook"]));
    for (const fn of made) expect(revokedFrom(fn)).toContain("public");
  });

  it("runs the team functions as the caller (RLS decides), the rest as definer", () => {
    for (const fn of ["creditfair_open", "creditfair_claim_step", "creditfair_save_step", "creditfair_clear_step", "creditfair_save_refresh"]) {
      expect(fnText(sql, fn)).toContain("security invoker");
    }
    for (const fn of [...INTERNAL.filter((f) => f !== "creditfair_signature_ok" && f !== "creditfair_applications_guard"), "creditfair_apply_pending", "creditfair_save_webhook"]) {
      expect(fnText(sql, fn)).toContain("security definer");
    }
  });
});

describe("0167 guard on creditfair_applications", () => {
  const INVOKER = ["creditfair_open", "creditfair_claim_step", "creditfair_save_step", "creditfair_clear_step", "creditfair_save_refresh"];

  it("refuses a team login's own insert or update outside the functions", () => {
    const guard = fnText(sql, "creditfair_applications_guard");
    expect(guard).not.toContain("security definer");   // current_user is the caller's role
    expect(guard).toMatch(/current_user = 'authenticated'/);
    expect(guard).toContain("current_setting('creditfair.team_fn', true)");
    expect(statements).toMatch(/create trigger trg_creditfair_applications_guard\s+before insert or update on public\.creditfair_applications\s+for each row execute function public\.creditfair_applications_guard\(\)/);
  });

  it("each team function marks its own transaction first", () => {
    for (const fn of INVOKER) {
      const body = fnText(sql, fn);
      const begin = body.indexOf("begin");
      expect(body.indexOf("perform set_config('creditfair.team_fn', 'on', true);"), fn).toBeGreaterThan(begin);
    }
  });

  it("takes a claim back, or lets it be cleared, only after CF_SENDING_STALE_MS", () => {
    const minutes = CF_SENDING_STALE_MS / 60_000;
    expect(fnText(sql, "creditfair_claim_step")).toContain(`interval '${minutes} minutes'`);
    expect(fnText(sql, "creditfair_clear_step")).toContain(`interval '${minutes} minutes'`);
  });

  it("never sends a done step again unless asked (p_again), and a once-only step never", () => {
    const claim = fnText(sql, "creditfair_claim_step");
    expect(paramsOf(sql, "creditfair_claim_step")).toEqual(["p_id bigint", "p_step text", "p_once boolean", "p_again boolean"]);
    expect(claim).toMatch(/st = 'done' and \(p_once or not coalesce\(p_again, false\)\)/);
    expect(fnText(sql, "creditfair_save_step")).toContain("not_claimed");
  });
});

describe("0167 step keys", () => {
  const pattern = (fn: string) => {
    const m = /!~ '([^']+)'/.exec(fnText(sql, fn));
    if (!m) throw new Error(`no step pattern in ${fn}`);
    return new RegExp(m[1]);
  };

  it("takes every step the routes claim, and nothing else", () => {
    const re = pattern("creditfair_claim_step");
    expect(pattern("creditfair_save_step").source).toBe(re.source);
    const keys = [...Object.keys(CF_ACTION_OF).filter((k) => k !== "doc"), "refs", "da", "offer",
      "doc:00000000-0000-4000-8000-000000000001", `doc:${cfDocRefForPath("aadhaar_front_path", "applications/x/front.jpg")}`];
    for (const k of keys) expect(re.test(k)).toBe(true);
    for (const k of ["doc:", "document", "create;drop", "doc:a b", `doc:${"x".repeat(121)}`, ""]) expect(re.test(k)).toBe(false);
  });
});
