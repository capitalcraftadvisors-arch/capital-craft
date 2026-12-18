"use client";

import { ReactNode, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Business, ModuleKey, getBusiness, getToken, routeForBusiness, setBusiness, portalAccess, canAccessModule, onSessionChangeElsewhere, logout, loginHref, currentPath, pageOpened } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { useIdleLogout } from "@/lib/use-idle-logout";

type Allow = "any" | "draft" | "approved" | "admin" | "status" | "self_edit";

type Props = {
  children: ReactNode;
  // Which states are allowed to view this page. Semantics:
  //   any        — anyone with a valid session
  //   admin      — matches business_type='admin'
  //   draft      — matches status='draft'
  //   approved   — the Partner Portal (/dashboard…). Matches iff portalAccess:
  //                any submitted EPC (under_review / on_hold / approved) or one
  //                with loans / insurance open (lib/auth). Locked parts show locked.
  //   status     — the "Under review" page. Matches a submitted EPC WITHOUT
  //                portal access — in practice a rejected one.
  //   self_edit  — epc_self_edited=false, for the one-time wizard re-entry.
  //                Available across submitted statuses (under_review /
  //                on_hold / approved / rejected). Once the EPC uses the
  //                pass, the DB trigger locks further non-admin writes.
  allow: Allow[];
  // Optional module gate (hierarchy). When set, an admin-type user must have
  // this module in their allowed_modules or they are bounced back to /admin.
  // This is what keeps an OPERATIONS_USER out of Analytics even by direct URL —
  // the check runs against the FRESHLY re-fetched row, not localStorage, and a
  // DB trigger prevents users from editing their own allowed_modules.
  requireModule?: ModuleKey;
};

export default function AuthGuard({ children, allow, requireModule }: Props) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  useIdleLogout(); // sign out after 1h of inactivity (egress precaution)
  // Another tab signed in as someone else (or out) → reload as that account, so
  // this tab never acts under a name it still shows.
  useEffect(() => onSessionChangeElsewhere(() => window.location.reload()), []);

  useEffect(() => {
    const token = getToken();
    const biz = getBusiness();
    if (!token || !biz) {
      // Signed out (or the 12-hour login ran out): after signing in, come back here.
      router.replace(loginHref(currentPath()));
      return;
    }

    // Re-fetch the business row so we catch admin-side status changes,
    // the self-edit lock flag, the loan_app_unlocked gate, and the hierarchy
    // role/allowed_modules (authoritative — never trust localStorage for
    // permission decisions). An EPC staff login (0119) also re-reads its own
    // role / modules in the same request.
    const member = biz.member ?? null;
    const cols = "id, status, business_type, current_step, contact_name, epc_self_edited, epc_self_edited_at, loan_app_unlocked, service_type, role, allowed_modules, parent_user_id, is_demo";
    // An EPC's Partner Portal v2 switch (0133) and plan (0150) come in the same read;
    // a database without them yet answers an error → read again with less.
    const epc = biz.business_type !== "admin";
    const read = (extra: string) => {
      const sel: string = (member ? `${cols}, epc_members(*)` : cols) + extra; // * — sees_all (0162) where the database has it
      let q = supabase().from("epc_business").select(sel).eq("id", biz.id);
      if (member) q = q.eq("epc_members.id", member.id);
      return q.maybeSingle();
    };
    type Sub = { portal_v2: boolean; plan?: Business["plan"] };
    type Row = Business & { epc_members?: { id: string; name: string; member_role: string; modules: string[]; active: boolean; sees_all?: boolean }[]; epc_subscriptions?: Sub | Sub[] | null };
    const withSub = (cols: string) => read(`, epc_subscriptions(${cols})`);
    (epc ? withSub("portal_v2, plan").then((r) => (r.error ? withSub("portal_v2") : r)).then((r) => (r.error ? read("") : r)) : read(""))
      .then((res) => {
        const data = res.data as unknown as Row | null;
        // A switched-off staff login can't read its company any more → signed out.
        const m = member ? data?.epc_members?.[0] : null;
        if (member && (!data || !m || !m.active)) {
          logout();
          router.replace("/login");
          return;
        }
        const { epc_members: _members, epc_subscriptions: subs, ...row } = data ?? ({} as Row);
        const sub = Array.isArray(subs) ? subs[0] : subs;
        // Merge so login-only fields (is_owner) survive the refresh.
        const latest: Business = data
          ? { ...biz, ...(row as Business), portal_v2: !!sub?.portal_v2, plan: sub?.plan ?? undefined,
              ...(m ? { member: { id: m.id, name: m.name, role: m.member_role as NonNullable<Business["member"]>["role"], modules: m.modules, sees_all: !!m.sees_all } } : {}) }
          : biz;
        if (data) setBusiness(latest);
        if (!matches(latest, allow)) {
          router.replace(routeForBusiness(latest));
          return;
        }
        // Module-level gate (e.g. Analytics is MAIN_ADMIN-only).
        if (requireModule && !canAccessModule(latest, requireModule)) {
          router.replace("/admin");
          return;
        }
        pageOpened(latest); // this tab's account; the login welcome plays on the home page only
        setReady(true);
      });
  }, [router, allow, requireModule]);

  if (!ready) {
    return (
      <main className="min-h-screen grid place-items-center">
        <p className="text-text-muted">Loading…</p>
      </main>
    );
  }
  return <>{children}</>;
}

function matches(b: Business, allow: Allow[]): boolean {
  if (allow.includes("any")) return true;
  if (b.business_type === "admin") return allow.includes("admin");
  if (b.status === "draft") return allow.includes("draft");

  // Partner Portal: a submitted EPC, or one with loans / insurance open.
  if (allow.includes("approved") && portalAccess(b)) return true;

  // Everything else routes through the "Under review" bucket. If the EPC has
  // portal access they shouldn't be here — refuse and let routeForBusiness
  // send them to /dashboard.
  if (b.status === "under_review" || b.status === "on_hold" || b.status === "rejected" || b.status === "approved") {
    if (portalAccess(b)) return false;
    if (allow.includes("status")) return true;
    // self_edit is a one-time pass available to any submitted EPC (status of
    // under_review / on_hold / approved / rejected — the outer branch above
    // already scoped us to those) that has NOT used their one edit yet. The
    // DB trigger + /api/epc/submit-self-edit enforce the lock via
    // epc_self_edited alone; no status guard needed here.
    if (
      allow.includes("self_edit") &&
      b.epc_self_edited !== true
    ) {
      return true;
    }
    return false;
  }
  return false;
}
