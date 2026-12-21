"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { parseId } from "@/lib/ids";
import { eq } from "drizzle-orm";
import { pool, withContext } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { normalizeIdentifier } from "@/lib/identifiers";
import { burnPasswordCheck, hashPassword, passwordProblem, verifyPassword } from "@/lib/auth/password";
import {
  contextOf, createSession, destroySession, getCurrentUser, requestIp, signOutOtherSessions, switchMembership,
} from "@/lib/auth/session";
import { audit } from "@/lib/audit";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: string; secret?: string; id?: number } | undefined;

const GENERIC = "The email/phone number or password is not correct.";

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const rawId = String(form.get("identifier") ?? "");
  const password = String(form.get("password") ?? "");
  const identifier = normalizeIdentifier(rawId);
  if (!identifier || !password) return { error: "Enter your email address or phone number, and your password." };

  const ip = await requestIp();
  const throttled = (await pool.query<{ t: string | null }>("select app.auth_throttled($1, $2) as t", [identifier, ip])).rows[0]?.t;
  if (throttled) {
    return { error: "Too many failed sign-in attempts. Please wait 15 minutes and try again, or ask your school to reset your password." };
  }
  const found = await pool.query("select * from app.auth_find_user($1)", [identifier]);
  const u = found.rows[0];
  if (!u) {
    await burnPasswordCheck(password);
    await pool.query("select app.auth_register_attempt(null, $1, false, 'unknown user', $2)", [identifier, ip]);
    return { error: GENERIC };
  }
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    return { error: "Too many failed attempts. Please wait 15 minutes and try again, or ask your school to reset your password." };
  }
  const ok = await verifyPassword(u.password_hash, password);
  if (!ok || u.status !== "active") {
    await pool.query("select app.auth_register_attempt($1, $2, false, $3, $4)", [u.id, identifier, ok ? "account disabled" : "bad password", ip]);
    return { error: ok ? "This account has been disabled. Please contact your school." : GENERIC };
  }

  const ms = (await pool.query("select * from app.auth_user_memberships($1)", [u.id])).rows;
  const usable = ms.filter((m) => m.school_status !== "suspended");
  if (!u.is_platform_admin && usable.length === 0) {
    await pool.query("select app.auth_register_attempt($1, $2, false, 'no active school', $3)", [u.id, identifier, ip]);
    return {
      error: ms.length
        ? "Your school's account is currently suspended. Please contact your school's administrator."
        : "Your account is not linked to any school yet. Please contact your school.",
    };
  }
  await pool.query("select app.auth_register_attempt($1, $2, true, '', $3)", [u.id, identifier, ip]);
  await createSession(u.id, usable.length === 1 ? usable[0].membership_id : null);

  if (u.must_change_password) redirect("/account/password");
  if (usable.length === 1) redirect("/dashboard");
  if (u.is_platform_admin && usable.length === 0) redirect("/platform");
  redirect("/select-school");
}

export async function logout() {
  await destroySession();
  redirect("/login");
}

export async function chooseSchool(form: FormData) {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  const raw = String(form.get("membershipId") ?? "");
  if (raw === "platform" && me.isPlatformAdmin) redirect("/platform");
  const id = parseId(raw);
  const ok = id !== null && (await switchMembership(id));
  redirect(ok ? "/dashboard" : "/select-school?error=1");
}

const PasswordSchema = z.object({ current: z.string().min(1), next: z.string(), confirm: z.string() });

export async function changePassword(_: FormState, form: FormData): Promise<FormState> {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  const p = PasswordSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: "Fill in all three fields." };
  const problem = passwordProblem(p.data.next);
  if (problem) return { fieldErrors: { next: problem } };
  if (p.data.next !== p.data.confirm) return { fieldErrors: { confirm: "The two new passwords do not match." } };
  if (p.data.next === p.data.current) return { fieldErrors: { next: "Choose a password different from the current one." } };

  const ctx = contextOf(me);
  const done = await withContext(ctx, async (tx) => {
    const [row] = await tx.select({ hash: users.passwordHash }).from(users).where(eq(users.id, me.userId));
    if (!row || !(await verifyPassword(row.hash, p.data.current))) return false;
    await tx.update(users).set({ passwordHash: await hashPassword(p.data.next), mustChangePassword: false }).where(eq(users.id, me.userId));
    if (ctx.schoolId || me.isPlatformAdmin) {
      await audit(tx, me, {
        schoolId: ctx.schoolId, action: "user.password_changed", entityType: "user", entityId: me.userId,
        summary: "Changed their own password", ip: await requestIp(),
      });
    }
    return true;
  });
  if (!done) return { fieldErrors: { current: "Your current password is not correct." } };
  await signOutOtherSessions();
  redirect(me.membership ? "/dashboard" : me.isPlatformAdmin ? "/platform" : "/select-school");
}
