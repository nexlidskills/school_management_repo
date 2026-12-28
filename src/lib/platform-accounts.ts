import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { memberships, users } from "@/lib/db/schema";
import type { CurrentUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { hashPassword, temporaryPassword } from "@/lib/auth/password";

export type AdminResetResult = { ok: true; name: string; secret: string } | { ok: false; error: string };

/**
 * Lets the platform team give a school administrator a new temporary password,
 * for when they are locked out and no other administrator at the school can
 * help. Only people who are an administrator of that school can be reset this
 * way; teachers, bursars and parents are reset by their own school.
 */
export async function resetSchoolAdminPassword(
  tx: Tx, me: CurrentUser, p: { schoolId: number; userId: number; ip?: string | null },
): Promise<AdminResetResult> {
  if (!me.isPlatformAdmin) return { ok: false, error: "Only the Termly platform team can do this." };
  if (p.userId === me.userId) return { ok: false, error: "Use “Password” at the top of the page to change your own password." };

  const [target] = await tx.select({ name: users.fullName, isPlatformAdmin: users.isPlatformAdmin, status: users.status })
    .from(memberships).innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.schoolId, p.schoolId), eq(memberships.userId, p.userId), eq(memberships.role, "school_admin")));
  if (!target) return { ok: false, error: "This person is not an administrator of this school." };
  if (target.isPlatformAdmin) return { ok: false, error: "Platform administrators change their own password." };
  if (target.status !== "active") return { ok: false, error: "This account is not active." };

  const secret = temporaryPassword();
  const hash = await hashPassword(secret);
  const done = await tx.update(users).set({ passwordHash: hash, mustChangePassword: true, failedLogins: 0, lockedUntil: null })
    .where(eq(users.id, p.userId)).returning({ id: users.id });
  if (!done.length) return { ok: false, error: "The password could not be reset." };
  // Sign them out everywhere: whoever had the old password loses access at once.
  await tx.execute(sql`select app.session_revoke_user(${p.userId})`);
  await audit(tx, me, {
    schoolId: p.schoolId, action: "user.password_reset", entityType: "user", entityId: p.userId,
    summary: `Termly reset the password of ${target.name} (school administrator)`, ip: p.ip ?? null,
  });
  return { ok: true, name: target.name, secret };
}
