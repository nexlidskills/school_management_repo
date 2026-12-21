"use server";

import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { withContext, pgErrorCode } from "@/lib/db";
import { memberships, schools, users } from "@/lib/db/schema";
import { contextOf, requestIp, requireSchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { hashPassword, temporaryPassword } from "@/lib/auth/password";
import { normalizeEmail, normalizePhone } from "@/lib/identifiers";
import { ROLE_LABELS, type SchoolRole } from "@/lib/permissions";
import type { FormState } from "./auth";

const ROLES = ["school_admin", "bursar", "teacher", "parent"] as const;

const NewUser = z.object({
  fullName: z.string().trim().min(2, "Enter the person's full name").max(120),
  email: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  role: z.enum(ROLES),
  title: z.string().trim().max(60).optional(),
});

/** Adds a person to the current school, creating an account or linking an existing one. */
export async function addSchoolUser(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("users.manage");
  const p = NewUser.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const email = p.data.email ? normalizeEmail(p.data.email) : null;
  const phone = p.data.phone ? normalizePhone(p.data.phone) : null;
  if (p.data.email && !email) return { fieldErrors: { email: "Enter a valid email address." } };
  if (p.data.phone && !phone) return { fieldErrors: { phone: "Enter a valid phone number, e.g. 0803 555 0111." } };
  if (!email && !phone) return { fieldErrors: { email: "Give an email address or a phone number so they can sign in." } };

  const role = p.data.role as SchoolRole;
  const ip = await requestIp();
  try {
    return await withContext(contextOf(me), async (tx) => {
      const found = await tx.execute<{ id: string | null }>(sql`select app.find_user_for_linking(${email}, ${phone}) as id`);
      let userId = found.rows[0]?.id ?? null;
      let secret: string | undefined;
      if (!userId) {
        userId = randomUUID();
        secret = temporaryPassword();
        await tx.insert(users).values({
          id: userId, fullName: p.data.fullName, email, phone, passwordHash: await hashPassword(secret), mustChangePassword: true,
        });
      }
      await tx.insert(memberships).values({
        schoolId: me.membership.schoolId, userId, role, title: p.data.title ?? "", createdBy: me.userId,
      });
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: secret ? "user.created" : "user.linked", entityType: "user", entityId: userId,
        summary: `${secret ? "Added" : "Linked existing account of"} ${p.data.fullName} as ${ROLE_LABELS[role]}`,
        changes: { role, email, phone }, ip,
      });
      revalidatePath("/settings/users");
      return secret
        ? { ok: `${p.data.fullName} can now sign in with ${email ?? phone} and this temporary password. Share it privately; they must change it at first sign-in.`, secret }
        : { ok: `${p.data.fullName} already has a Termly account. They can sign in with their existing password and will now see your school.` };
    });
  } catch (e) {
    if (pgErrorCode(e) === "23505") return { error: "This person already has this role in your school." };
    throw e;
  }
}

/** Disables or re-enables a person's access to the current school. */
export async function setMembershipStatus(form: FormData) {
  const me = await requireSchoolUser("users.manage");
  const id = z.string().uuid().parse(form.get("membershipId"));
  const status = z.enum(["active", "disabled"]).parse(form.get("status"));
  if (id === me.membership.id) throw new Error("You cannot disable your own access.");
  await withContext(contextOf(me), async (tx) => {
    const [m] = await tx
      .update(memberships).set({ status })
      .where(and(eq(memberships.id, id), eq(memberships.schoolId, me.membership.schoolId)))
      .returning({ userId: memberships.userId, role: memberships.role });
    if (!m) throw new Error("Not found");
    const [u] = await tx.select({ name: users.fullName }).from(users).where(eq(users.id, m.userId));
    if (status === "disabled") await tx.execute(sql`select app.session_revoke_user(${m.userId})`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: status === "disabled" ? "membership.disabled" : "membership.enabled",
      entityType: "membership", entityId: id,
      summary: `${status === "disabled" ? "Removed access for" : "Restored access for"} ${u?.name ?? "a user"} (${ROLE_LABELS[m.role as SchoolRole]})`,
      ip: await requestIp(),
    });
  });
  revalidatePath("/settings/users");
}

/** Issues a temporary password. Only possible for people who belong to this school alone. */
export async function resetUserPassword(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("users.manage");
  const userId = z.string().uuid().parse(form.get("userId"));
  if (userId === me.userId) return { error: "Use “Password” at the top of the page to change your own password." };
  const secret = temporaryPassword();
  const hash = await hashPassword(secret);
  return withContext(contextOf(me), async (tx) => {
    const done = await tx.update(users).set({ passwordHash: hash, mustChangePassword: true, failedLogins: 0, lockedUntil: null })
      .where(eq(users.id, userId)).returning({ name: users.fullName });
    if (!done.length) {
      return { error: "This person also uses Termly at another school, so only they or Termly support can reset their password." };
    }
    await tx.execute(sql`select app.session_revoke_user(${userId})`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "user.password_reset", entityType: "user", entityId: userId,
      summary: `Reset the password of ${done[0].name}`, ip: await requestIp(),
    });
    return { ok: `Temporary password for ${done[0].name}. Share it privately; they must change it when they sign in.`, secret };
  });
}

const Profile = z.object({
  address: z.string().trim().max(200),
  city: z.string().trim().max(80),
  state: z.string().trim().max(80),
  phone: z.string().trim().max(40),
  email: z.string().trim().max(120),
  motto: z.string().trim().max(120),
});

export async function updateSchoolProfile(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("school.edit");
  const p = Profile.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: "Please check the details and try again." };
  const email = p.data.email ? normalizeEmail(p.data.email) : null;
  if (p.data.email && !email) return { fieldErrors: { email: "Enter a valid email address." } };
  const next = { ...p.data, email };
  await withContext(contextOf(me), async (tx) => {
    const [before] = await tx.select().from(schools).where(eq(schools.id, me.membership.schoolId));
    await tx.update(schools).set(next).where(eq(schools.id, me.membership.schoolId));
    const changes = Object.fromEntries(
      Object.entries(next)
        .filter(([k, v]) => (before as Record<string, unknown>)[k] !== v)
        .map(([k, v]) => [k, { from: (before as Record<string, unknown>)[k], to: v }]),
    );
    if (Object.keys(changes).length) {
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "school.profile_updated", entityType: "school", entityId: me.membership.schoolId,
        summary: `Updated school details (${Object.keys(changes).join(", ")})`, changes, ip: await requestIp(),
      });
    }
  });
  revalidatePath("/settings/school");
  return { ok: "School details saved." };
}
