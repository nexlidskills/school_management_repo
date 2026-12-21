import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, randomBytes } from "node:crypto";
import { pool, type DbContext } from "@/lib/db";
import { roleCan, type Permission, type SchoolRole } from "@/lib/permissions";
import type { FeatureKey } from "@/lib/features";

const COOKIE = "termly_session";
const TTL_HOURS = 12;

export type Membership = {
  id: string;
  schoolId: string;
  schoolName: string;
  role: SchoolRole;
  title: string;
};

export type CurrentUser = {
  sessionId: string;
  userId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  isPlatformAdmin: boolean;
  mustChangePassword: boolean;
  membership: Membership | null;
};

function hashToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

export async function requestIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

export async function createSession(userId: string, membershipId: string | null) {
  const token = randomBytes(32).toString("base64url");
  const h = await headers();
  await pool.query("select app.session_create($1, $2, $3, $4, $5, $6)", [
    userId, hashToken(token), membershipId, TTL_HOURS, await requestIp(), h.get("user-agent") ?? "",
  ]);
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: TTL_HOURS * 3600,
  });
}

async function currentTokenHash(): Promise<Buffer | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  return token ? hashToken(token) : null;
}

export async function switchMembership(membershipId: string): Promise<boolean> {
  const h = await currentTokenHash();
  if (!h) return false;
  const r = await pool.query<{ ok: boolean }>("select app.session_set_membership($1, $2) as ok", [h, membershipId]);
  return r.rows[0]?.ok === true;
}

export async function destroySession() {
  const h = await currentTokenHash();
  if (h) await pool.query("select app.session_delete($1)", [h]);
  (await cookies()).delete(COOKIE);
}

export async function signOutOtherSessions() {
  const h = await currentTokenHash();
  if (h) await pool.query("select app.session_delete_others($1)", [h]);
}

/** The signed-in user for this request (resolved once per request). */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const h = await currentTokenHash();
  if (!h) return null;
  const r = await pool.query("select * from app.session_resolve($1)", [h]);
  const row = r.rows[0];
  if (!row) return null;
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    isPlatformAdmin: row.is_platform_admin,
    mustChangePassword: row.must_change_password,
    membership: row.membership_id && row.school_id
      ? { id: row.membership_id, schoolId: row.school_id, schoolName: row.school_name, role: row.role, title: row.title }
      : null,
  };
});

export function contextOf(u: CurrentUser): DbContext {
  return { userId: u.userId, schoolId: u.membership?.schoolId ?? null };
}

export async function requireUser(): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u) redirect("/login");
  if (u.mustChangePassword) redirect("/account/password");
  return u;
}

export type SchoolUser = CurrentUser & { membership: Membership };

/** A user working inside a school. Optionally requires a permission. */
export async function requireSchoolUser(permission?: Permission): Promise<SchoolUser> {
  const u = await requireUser();
  if (!u.membership) redirect(u.isPlatformAdmin ? "/platform" : "/select-school");
  if (permission && !roleCan(u.membership.role, permission)) redirect("/dashboard?denied=1");
  return u as SchoolUser;
}

export async function requirePlatformAdmin(): Promise<CurrentUser> {
  const u = await requireUser();
  if (!u.isPlatformAdmin) redirect("/dashboard?denied=1");
  return u;
}

/** Features enabled for a school (plan plus per-school overrides). */
export const getSchoolFeatures = cache(async (schoolId: string): Promise<Set<FeatureKey>> => {
  const r = await pool.query<{ f: FeatureKey }>("select app.school_features($1) as f", [schoolId]);
  return new Set(r.rows.map((x) => x.f));
});
