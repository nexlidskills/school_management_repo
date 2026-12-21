"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { zId } from "@/lib/ids";
import { sql } from "drizzle-orm";
import { withContext, one, type Tx } from "@/lib/db";
import { contextOf, requestIp, requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal, zodErrors } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { formatPhone, normalizeEmail, normalizePhone } from "@/lib/identifiers";
import { provisionMember } from "@/lib/provision";
import { ROLE_LABELS } from "@/lib/permissions";
import type { FormState } from "./auth";

const id = zId();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");
const txt = (max: number) => z.string().trim().max(max).optional().default("");
const optDay = z.union([day, z.literal("")]).optional().transform((v) => v || null);
const optId = z.union([id, z.literal("")]).optional().transform((v) => v || null);

async function manager() {
  return requireSchoolUser("staff.manage");
}

async function run(me: SchoolUser, staffId: number | null, fn: (tx: Tx, ip: string | null) => Promise<FormState>, duplicate?: string): Promise<FormState> {
  if (!(await hasFeature(me, "academics"))) return { error: "Your school's plan does not include this feature." };
  const ip = await requestIp();
  try {
    const r = await withContext(contextOf(me), (tx) => fn(tx, ip));
    revalidatePath("/staff");
    if (staffId) revalidatePath(`/staff/${staffId}`);
    return r;
  } catch (e) {
    return dbRefusal(e, duplicate);
  }
}

const Person = z.object({
  title: txt(20),
  first_name: z.string().trim().min(1, "Enter the first name").max(60),
  last_name: z.string().trim().min(1, "Enter the surname").max(60),
  other_names: txt(60),
  gender: z.union([z.enum(["male", "female"]), z.literal("")]).optional().transform((v) => v || null),
  date_of_birth: optDay,
  phone: txt(40),
  email: txt(120),
  address: txt(200),
  qualification: txt(160),
  department_id: optId,
  position_id: optId,
  employment_type: z.enum(["full_time", "part_time", "contract", "volunteer"]),
  employed_on: optDay,
});

function contacts(d: { phone: string; email: string }) {
  const phone = d.phone ? normalizePhone(d.phone) : null;
  const email = d.email ? normalizeEmail(d.email) : null;
  if (d.phone && !phone) return { error: "Enter a valid phone number, e.g. 0803 555 0111." } as const;
  if (d.email && !email) return { error: "Enter a valid email address." } as const;
  return { phone, email } as const;
}

const NewStaff = Person.extend({
  staff_no: txt(30),
  login_role: z.union([z.enum(["teacher", "bursar", "school_admin"]), z.literal("")]).optional().default(""),
  login_title: txt(60),
});

export async function createStaff(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = NewStaff.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  const c = contacts(d);
  if ("error" in c) return { error: c.error };
  if (d.login_role && !c.phone && !c.email) return { error: "A sign-in needs an email address or phone number." };
  return run(me, null, async (tx, ip): Promise<FormState> => {
    const staffNo = d.staff_no || (await one<{ n: string }>(tx, sql`select app.next_number('staff', 0) as n`))!.n;
    const name = [d.title, d.first_name, d.last_name].filter(Boolean).join(" ");
    let userId: number | null = null;
    let secret: string | undefined;
    let note = "";
    if (d.login_role) {
      const r = await provisionMember(tx, me, { fullName: name, email: c.email, phone: c.phone, role: d.login_role, title: d.login_title });
      userId = r.userId;
      secret = r.secret;
      note = r.secret
        ? ` They can sign in as ${ROLE_LABELS[d.login_role].toLowerCase()} with ${c.email ?? formatPhone(c.phone)} and the temporary password below.`
        : ` Their existing Termly account was linked as ${ROLE_LABELS[d.login_role].toLowerCase()}.`;
    }
    const s = await one<{ id: number }>(tx, sql`
      insert into staff(school_id, staff_no, user_id, title, first_name, last_name, other_names, gender, date_of_birth, phone, email,
        address, qualification, department_id, position_id, employment_type, employed_on)
      values (${me.membership.schoolId}, ${staffNo}, ${userId}, ${d.title}, ${d.first_name}, ${d.last_name}, ${d.other_names}, ${d.gender},
        ${d.date_of_birth}, ${c.phone}, ${c.email}, ${d.address}, ${d.qualification}, ${d.department_id}, ${d.position_id},
        ${d.employment_type}, ${d.employed_on})
      returning id`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "staff.created", entityType: "staff", entityId: s!.id,
      summary: `Added staff member ${name} (${staffNo})${d.login_role ? ` with ${ROLE_LABELS[d.login_role].toLowerCase()} sign-in` : ""}`, ip,
    });
    return { ok: `${name} added as ${staffNo}.${note}`, secret, id: s!.id };
  }, "That staff number, or that person's login, is already used by another staff record.");
}

const EditStaff = Person.extend({ staff_id: id });

export async function updateStaff(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = EditStaff.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const { staff_id, ...d } = p.data;
  const c = contacts(d);
  if ("error" in c) return { error: c.error };
  return run(me, staff_id, async (tx, ip) => {
    const before = await one<Record<string, unknown>>(tx, sql`select * from staff where id = ${staff_id}`);
    if (!before) return { error: "Staff record not found." };
    const next: Record<string, unknown> = { ...d, phone: c.phone, email: c.email };
    await tx.execute(sql`update staff set title = ${d.title}, first_name = ${d.first_name}, last_name = ${d.last_name},
      other_names = ${d.other_names}, gender = ${d.gender}, date_of_birth = ${d.date_of_birth}, phone = ${c.phone}, email = ${c.email},
      address = ${d.address}, qualification = ${d.qualification}, department_id = ${d.department_id}, position_id = ${d.position_id},
      employment_type = ${d.employment_type}, employed_on = ${d.employed_on}
      where id = ${staff_id}`);
    const changes = Object.fromEntries(Object.entries(next).filter(([k, v]) => (before[k] ?? null) !== (v ?? null)).map(([k, v]) => [k, { from: before[k], to: v }]));
    if (Object.keys(changes).length) {
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "staff.updated", entityType: "staff", entityId: staff_id,
        summary: `Updated staff record of ${d.first_name} ${d.last_name} (${Object.keys(changes).join(", ").replaceAll("_", " ")})`, changes, ip,
      });
    }
    return { ok: "Saved." };
  });
}

const StatusForm = z.object({
  staff_id: id,
  status: z.enum(["active", "on_leave", "exited"]),
  exited_on: optDay,
  exit_reason: txt(300),
});

export async function setStaffStatus(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = StatusForm.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  if (d.status === "exited" && (!d.exited_on || d.exit_reason.length < 3)) return { error: "Give the leaving date and the reason." };
  return run(me, d.staff_id, async (tx, ip) => {
    const s = await one<{ name: string; user_id: number | null; old: string }>(tx, sql`
      select first_name || ' ' || last_name as name, user_id, status as old from staff where id = ${d.staff_id}`);
    if (!s) return { error: "Staff record not found." };
    if (s.user_id === me.userId && d.status === "exited") return { error: "You cannot record yourself as having left." };
    await tx.execute(sql`update staff set status = ${d.status},
      exited_on = ${d.status === "exited" ? d.exited_on : null}, exit_reason = ${d.status === "exited" ? d.exit_reason : ""}
      where id = ${d.staff_id}`);
    let note = "";
    if (d.status === "exited" && s.user_id) {
      // Leaving the school also removes their sign-in to this school.
      await tx.execute(sql`update memberships set status = 'disabled' where user_id = ${s.user_id} and role <> 'parent'`);
      await tx.execute(sql`select app.session_revoke_user(${s.user_id})`);
      note = " Their sign-in to this school has been removed.";
    }
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "staff.status_changed", entityType: "staff", entityId: d.staff_id,
      summary: `${s.name}: ${s.old.replace("_", " ")} → ${d.status.replace("_", " ")}${d.exit_reason ? ` (${d.exit_reason})` : ""}`,
      changes: { status: { from: s.old, to: d.status }, exited_on: d.exited_on, exit_reason: d.exit_reason }, ip,
    });
    return { ok: `Status saved.${note}` };
  });
}

export async function giveStaffLogin(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = z.object({ staff_id: id, role: z.enum(["teacher", "bursar", "school_admin"]), title: txt(60) }).safeParse(Object.fromEntries(form));
  if (!p.success) return { error: "Choose a role." };
  const d = p.data;
  return run(me, d.staff_id, async (tx, ip) => {
    const s = await one<{ name: string; email: string | null; phone: string | null; user_id: number | null; status: string }>(tx, sql`
      select concat_ws(' ', nullif(title, ''), first_name, last_name) as name, email::text, phone, user_id, status from staff where id = ${d.staff_id}`);
    if (!s) return { error: "Staff record not found." };
    if (s.status === "exited") return { error: "This person has left the school." };
    if (!s.email && !s.phone) return { error: "Add an email address or phone number to the staff record first." };
    const r = await provisionMember(tx, me, { fullName: s.name, email: s.email, phone: s.phone, role: d.role, title: d.title });
    if (!s.user_id) await tx.execute(sql`update staff set user_id = ${r.userId} where id = ${d.staff_id}`);
    else if (s.user_id !== r.userId) return { error: "This staff record is linked to a different account." };
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "staff.login_given", entityType: "staff", entityId: d.staff_id,
      summary: `Gave ${s.name} ${ROLE_LABELS[d.role].toLowerCase()} sign-in${r.linkedExisting ? " (linked existing account)" : ""}`, ip,
    });
    return {
      ok: r.alreadyMember ? `${s.name} already had this role; access is active.`
        : r.secret ? `${s.name} can sign in with ${s.email ?? formatPhone(s.phone)} and the temporary password below.`
        : `${s.name}'s existing Termly account now has this role.`,
      secret: r.secret,
    };
  });
}

const Named = z.object({ kind: z.enum(["department", "position"]), name: z.string().trim().min(2, "Enter a name").max(80) });

export async function addDepartmentOrPosition(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = Named.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const { kind, name } = p.data;
  return run(me, null, async (tx, ip) => {
    const table = kind === "department" ? sql`departments` : sql`positions`;
    const r = await one<{ id: number }>(tx, sql`insert into ${table}(school_id, name) values (${me.membership.schoolId}, ${name}) returning id`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: `${kind}.created`, entityType: kind, entityId: r!.id, summary: `Added ${kind} ${name}`, ip,
    });
    return { ok: `${name} added.` };
  }, `That ${p.data.kind} already exists.`);
}
