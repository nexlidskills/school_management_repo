"use server";

import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { withContext, pgErrorCode } from "@/lib/db";
import { features, memberships, schoolFeatureOverrides, schools, users } from "@/lib/db/schema";
import { requestIp, requirePlatformAdmin } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { hashPassword, temporaryPassword } from "@/lib/auth/password";
import { normalizeEmail, normalizePhone } from "@/lib/identifiers";
import type { FormState } from "./auth";

const LEVELS = ["nursery", "primary", "junior_secondary", "senior_secondary"] as const;

const NewSchool = z.object({
  name: z.string().trim().min(3, "Enter the school's full name").max(120),
  shortCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/, "2 to 8 letters or digits, e.g. GMS"),
  planKey: z.string().min(1),
  status: z.enum(["trial", "active"]),
  subscriptionEndsOn: z.string().optional(),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(40).optional(),
  adminName: z.string().trim().min(2, "Enter the administrator's name"),
  adminTitle: z.string().trim().max(60).optional(),
  adminEmail: z.string().trim().optional(),
  adminPhone: z.string().trim().optional(),
});

export async function createSchool(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePlatformAdmin();
  const p = NewSchool.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const levels = form.getAll("levels").map(String).filter((l): l is (typeof LEVELS)[number] => (LEVELS as readonly string[]).includes(l));
  if (!levels.length) return { fieldErrors: { levels: "Choose at least one level." } };
  const email = p.data.adminEmail ? normalizeEmail(p.data.adminEmail) : null;
  const phone = p.data.adminPhone ? normalizePhone(p.data.adminPhone) : null;
  if (p.data.adminEmail && !email) return { fieldErrors: { adminEmail: "Enter a valid email address." } };
  if (p.data.adminPhone && !phone) return { fieldErrors: { adminPhone: "Enter a valid phone number." } };
  if (!email && !phone) return { fieldErrors: { adminEmail: "Give an email or phone number for the administrator." } };

  const schoolId = randomUUID();
  const ip = await requestIp();
  let result: FormState;
  try {
    result = await withContext({ userId: me.userId, schoolId: null }, async (tx) => {
      await tx.insert(schools).values({
        id: schoolId, name: p.data.name, shortCode: p.data.shortCode, levels, planKey: p.data.planKey, status: p.data.status,
        subscriptionEndsOn: p.data.subscriptionEndsOn || null, address: "", city: p.data.city ?? "", state: p.data.state ?? "",
        phone: p.data.phone ?? "", email: null, motto: "",
      });
      const found = await tx.execute<{ id: string | null }>(sql`select app.find_user_for_linking(${email}, ${phone}) as id`);
      let userId = found.rows[0]?.id ?? null;
      let secret: string | undefined;
      if (!userId) {
        userId = randomUUID();
        secret = temporaryPassword();
        await tx.insert(users).values({ id: userId, fullName: p.data.adminName, email, phone, passwordHash: await hashPassword(secret) });
      }
      await tx.insert(memberships).values({ schoolId, userId, role: "school_admin", title: p.data.adminTitle || "Principal", createdBy: me.userId });
      await audit(tx, me, {
        schoolId, action: "school.created", entityType: "school", entityId: schoolId,
        summary: `School account created on the ${p.data.planKey} plan, with ${p.data.adminName} as administrator`, ip,
      });
      return {
        id: schoolId,
        ok: secret
          ? `${p.data.name} is ready. ${p.data.adminName} can sign in with ${email ?? phone} and this temporary password, then must choose their own.`
          : `${p.data.name} is ready. ${p.data.adminName} already had a Termly account and can sign in with their existing password.`,
        secret,
      };
    });
  } catch (e) {
    if (pgErrorCode(e) === "23505") return { fieldErrors: { shortCode: "Another school already uses this code." } };
    throw e;
  }
  revalidatePath("/platform");
  return result;
}

const Account = z.object({
  schoolId: z.string().uuid(),
  status: z.enum(["trial", "active", "suspended"]),
  planKey: z.string().min(1),
  subscriptionEndsOn: z.string().optional(),
});

export async function updateSchoolAccount(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePlatformAdmin();
  const p = Account.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: "Please check the values." };
  await withContext({ userId: me.userId, schoolId: null }, async (tx) => {
    const [before] = await tx.select().from(schools).where(eq(schools.id, p.data.schoolId));
    if (!before) throw new Error("School not found");
    const next = { status: p.data.status, planKey: p.data.planKey, subscriptionEndsOn: p.data.subscriptionEndsOn || null };
    await tx.update(schools).set(next).where(eq(schools.id, p.data.schoolId));
    const changes = Object.fromEntries(
      Object.entries(next).filter(([k, v]) => (before as Record<string, unknown>)[k] !== v)
        .map(([k, v]) => [k, { from: (before as Record<string, unknown>)[k], to: v }]),
    );
    if (Object.keys(changes).length) {
      await audit(tx, me, {
        schoolId: p.data.schoolId,
        action: next.status === "suspended" && before.status !== "suspended" ? "school.suspended" : "school.account_updated",
        entityType: "school", entityId: p.data.schoolId,
        summary: `Account changed by Termly: ${Object.keys(changes).join(", ")}`, changes, ip: await requestIp(),
      });
    }
  });
  revalidatePath(`/platform/schools/${p.data.schoolId}`);
  return { ok: "Account saved." };
}

/** mode: "plan" follows the plan, "on"/"off" overrides it for this school. */
export async function setSchoolFeature(form: FormData) {
  const me = await requirePlatformAdmin();
  const schoolId = z.string().uuid().parse(form.get("schoolId"));
  const featureKey = z.string().regex(/^[a-z_]+$/).parse(form.get("featureKey"));
  const mode = z.enum(["plan", "on", "off"]).parse(form.get("mode"));
  await withContext({ userId: me.userId, schoolId: null }, async (tx) => {
    const where = and(eq(schoolFeatureOverrides.schoolId, schoolId), eq(schoolFeatureOverrides.featureKey, featureKey));
    if (mode === "plan") await tx.delete(schoolFeatureOverrides).where(where);
    else {
      await tx.insert(schoolFeatureOverrides)
        .values({ schoolId, featureKey, enabled: mode === "on", reason: mode === "on" ? "Add-on" : "Switched off", updatedBy: me.userId })
        .onConflictDoUpdate({
          target: [schoolFeatureOverrides.schoolId, schoolFeatureOverrides.featureKey],
          set: { enabled: mode === "on", updatedBy: me.userId, updatedAt: new Date() },
        });
    }
    const [f] = await tx.select({ name: features.name }).from(features).where(eq(features.key, featureKey));
    if (!f) throw new Error("Unknown feature");
    await audit(tx, me, {
      schoolId, action: "school.feature_changed", entityType: "feature", entityId: featureKey,
      summary: `${f.name} ${mode === "plan" ? "set to follow the plan" : mode === "on" ? "switched on" : "switched off"}`,
      ip: await requestIp(),
    });
  });
  revalidatePath(`/platform/schools/${schoolId}`);
}
