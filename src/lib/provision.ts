import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { memberships } from "@/lib/db/schema";
import { hashPassword, temporaryPassword } from "@/lib/auth/password";
import type { SchoolUser } from "@/lib/auth/session";
import type { SchoolRole } from "@/lib/permissions";

/** Creates a sign-in account (through app.create_user) and returns its id. */
export async function createUser(
  tx: Tx,
  u: { fullName: string; email: string | null; phone: string | null; password: string },
): Promise<number> {
  const r = await tx.execute<{ id: number }>(
    sql`select app.create_user(${u.fullName}, ${u.email}, ${u.phone}, ${await hashPassword(u.password)}) as id`,
  );
  return r.rows[0].id;
}

export type Provisioned = { userId: number; secret?: string; linkedExisting: boolean; alreadyMember: boolean };

/**
 * Gives a person a role in the current school. Links their existing Termly
 * account when the email or phone is already registered (one login across
 * schools), otherwise creates an account with a temporary password that is
 * returned once and must be changed at first sign-in.
 */
export async function provisionMember(
  tx: Tx,
  me: SchoolUser,
  p: { fullName: string; email: string | null; phone: string | null; role: SchoolRole; title?: string },
): Promise<Provisioned> {
  const found = await tx.execute<{ id: number | null }>(sql`select app.find_user_for_linking(${p.email}, ${p.phone}) as id`);
  let userId = found.rows[0]?.id ?? null;
  let secret: string | undefined;
  const linkedExisting = !!userId;
  if (!userId) {
    secret = temporaryPassword();
    userId = await createUser(tx, { fullName: p.fullName, email: p.email, phone: p.phone, password: secret });
  }
  const existing = await tx.select({ id: memberships.id, status: memberships.status }).from(memberships)
    .where(and(eq(memberships.schoolId, me.membership.schoolId), eq(memberships.userId, userId), eq(memberships.role, p.role)));
  if (existing.length) {
    if (existing[0].status !== "active") await tx.update(memberships).set({ status: "active" }).where(eq(memberships.id, existing[0].id));
    return { userId, secret, linkedExisting, alreadyMember: true };
  }
  await tx.insert(memberships).values({
    schoolId: me.membership.schoolId, userId, role: p.role, title: p.title ?? "", createdBy: me.userId,
  });
  return { userId, secret, linkedExisting, alreadyMember: false };
}
