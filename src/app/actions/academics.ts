"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseId, zId } from "@/lib/ids";
import { sql } from "drizzle-orm";
import { withContext, one, rows } from "@/lib/db";
import { contextOf, requestIp, requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal, zodErrors } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { LEVELS } from "@/lib/school";
import type { FormState } from "./auth";

const id = zId();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");
const optDay = z.union([day, z.literal("")]).transform((v) => v || null);

async function admin() {
  return requireSchoolUser("academics.manage");
}

async function run(me: SchoolUser, fn: (tx: Parameters<Parameters<typeof withContext>[1]>[0], ip: string | null) => Promise<FormState>, duplicate?: string): Promise<FormState> {
  if (!(await hasFeature(me, "academics"))) return { error: "Your school's plan does not include this feature." };
  const ip = await requestIp();
  try {
    const r = await withContext(contextOf(me), (tx) => fn(tx, ip));
    revalidatePath("/academics", "layout");
    return r;
  } catch (e) {
    return dbRefusal(e, duplicate);
  }
}

// ---------------------------------------------------------------------------
// Sessions and terms
// ---------------------------------------------------------------------------
const NewSession = z.object({
  name: z.string().trim().regex(/^\d{4}\/\d{4}$/, "Name the session like 2027/2028"),
  t1_start: day, t1_end: day, t2_start: day, t2_end: day, t3_start: day, t3_end: day,
  next_start: optDay,
  copy_subjects: z.string().optional(),
});

export async function createSession(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const p = NewSession.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  const [a, b] = d.name.split("/").map(Number);
  if (b !== a + 1) return { fieldErrors: { name: "The second year must follow the first, e.g. 2027/2028." } };
  return run(me, async (tx, ip) => {
    const s = await one<{ id: number }>(tx, sql`
      insert into academic_sessions(school_id, name, starts_on, ends_on)
      values (${me.membership.schoolId}, ${d.name}, ${d.t1_start}, ${d.t3_end}) returning id`);
    const terms: [number, string, string, string | null][] = [
      [1, d.t1_start, d.t1_end, d.t2_start], [2, d.t2_start, d.t2_end, d.t3_start], [3, d.t3_start, d.t3_end, d.next_start],
    ];
    for (const [ord, st, en, next] of terms) {
      await tx.execute(sql`insert into terms(school_id, session_id, ordinal, starts_on, ends_on, next_term_begins_on)
        values (${me.membership.schoolId}, ${s!.id}, ${ord}, ${st}, ${en}, ${next})`);
    }
    let copied = 0;
    if (d.copy_subjects) {
      const r = await tx.execute(sql`
        insert into class_subjects(school_id, session_id, class_id, subject_id, is_core)
        select cs.school_id, ${s!.id}, cs.class_id, cs.subject_id, cs.is_core
        from class_subjects cs
        where cs.session_id = (select x.id from academic_sessions x where x.id <> ${s!.id} order by x.starts_on desc limit 1)`);
      copied = r.rowCount ?? 0;
    }
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "session.created", entityType: "academic_session", entityId: s!.id,
      summary: `Created the ${d.name} session with three terms${copied ? ` and copied ${copied} class subjects` : ""}`, changes: d, ip,
    });
    return { ok: `Session ${d.name} created with its three terms.` };
  }, "A session with that name already exists.");
}

const TermDates = z.object({ term_id: id, starts_on: day, ends_on: day, next_term_begins_on: optDay });

export async function updateTermDates(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const p = TermDates.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  return run(me, async (tx, ip) => {
    const t = await one<{ session_id: number; ordinal: number; name: string; starts_on: string; ends_on: string; next_term_begins_on: string | null; session: string }>(tx, sql`
      select t.session_id, t.ordinal, t.name, t.starts_on, t.ends_on, t.next_term_begins_on, s.name as session
      from terms t join academic_sessions s on s.id = t.session_id where t.id = ${d.term_id}`);
    if (!t) return { error: "Term not found." };
    // Widen the session while the term moves, then fit it to the first and third terms again.
    await tx.execute(sql`update academic_sessions set starts_on = least(starts_on, ${d.starts_on}::date), ends_on = greatest(ends_on, ${d.ends_on}::date) where id = ${t.session_id}`);
    await tx.execute(sql`update terms set starts_on = ${d.starts_on}, ends_on = ${d.ends_on}, next_term_begins_on = ${d.next_term_begins_on} where id = ${d.term_id}`);
    await tx.execute(sql`update academic_sessions s set
        starts_on = (select starts_on from terms where session_id = s.id and ordinal = 1),
        ends_on = (select ends_on from terms where session_id = s.id and ordinal = 3)
      where s.id = ${t.session_id}`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "term.dates_changed", entityType: "term", entityId: d.term_id,
      summary: `Changed the dates of the ${t.name.toLowerCase()}, ${t.session}`,
      changes: {
        starts_on: { from: t.starts_on, to: d.starts_on }, ends_on: { from: t.ends_on, to: d.ends_on },
        next_term_begins_on: { from: t.next_term_begins_on, to: d.next_term_begins_on },
      }, ip,
    });
    return { ok: "Term dates saved." };
  });
}

export async function setCurrentTerm(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const termId = id.parse(form.get("term_id"));
  return run(me, async (tx, ip) => {
    const before = await one<{ name: string; session: string }>(tx, sql`
      select t.name, s.name as session from terms t join academic_sessions s on s.id = t.session_id where t.status = 'active'`);
    await tx.execute(sql`select app.activate_term(${termId})`);
    const t = await one<{ name: string; session: string }>(tx, sql`
      select t.name, s.name as session from terms t join academic_sessions s on s.id = t.session_id where t.id = ${termId}`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "term.activated", entityType: "term", entityId: termId,
      summary: `Made the ${t!.name.toLowerCase()} of ${t!.session} the current term${before ? ` (closed the ${before.name.toLowerCase()} of ${before.session})` : ""}`, ip,
    });
    return { ok: `The ${t!.name.toLowerCase()} of ${t!.session} is now the current term.` };
  });
}

export async function closeTerm(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const termId = id.parse(form.get("term_id"));
  return run(me, async (tx, ip) => {
    const t = await one<{ name: string; session: string; session_id: number; ordinal: number }>(tx, sql`
      update terms t set status = 'closed', closed_at = now() from academic_sessions s
      where t.id = ${termId} and s.id = t.session_id and t.status = 'active'
      returning t.name, s.name as session, t.session_id, t.ordinal`);
    if (!t) return { error: "Only the current term can be closed." };
    if (t.ordinal === 3) await tx.execute(sql`update academic_sessions set status = 'closed' where id = ${t.session_id}`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "term.closed", entityType: "term", entityId: termId,
      summary: `Closed the ${t.name.toLowerCase()} of ${t.session}${t.ordinal === 3 ? " and the session" : ""}`, ip,
    });
    return { ok: `The ${t.name.toLowerCase()} is closed.` };
  });
}

// ---------------------------------------------------------------------------
// Classes and arms
// ---------------------------------------------------------------------------
const NewClass = z.object({
  name: z.string().trim().min(2, "Name the class, e.g. JSS 1").max(40),
  level: z.enum(LEVELS),
  arms: z.string().trim().max(60),
  is_terminal: z.string().optional(),
});

function armList(raw: string) {
  const list = raw.split(/[,\s]+/).map((a) => a.trim()).filter(Boolean);
  return [...new Set(list.length ? list : ["A"])];
}

export async function createClass(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const p = NewClass.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const arms = armList(p.data.arms);
  if (arms.some((a) => a.length > 20)) return { fieldErrors: { arms: "Arm names must be short, e.g. A, B or Gold." } };
  return run(me, async (tx, ip) => {
    const c = await one<{ id: number }>(tx, sql`
      insert into classes(school_id, name, level, sort_order, is_terminal)
      values (${me.membership.schoolId}, ${p.data.name}, ${p.data.level},
              coalesce((select max(sort_order) from classes), 0) + 10, ${!!p.data.is_terminal})
      returning id`);
    for (const a of arms) await tx.execute(sql`insert into class_arms(school_id, class_id, name) values (${me.membership.schoolId}, ${c!.id}, ${a})`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "class.created", entityType: "class", entityId: c!.id,
      summary: `Created class ${p.data.name} with arm${arms.length > 1 ? "s" : ""} ${arms.join(", ")}`, ip,
    });
    return { ok: `${p.data.name} created.` };
  }, "A class with that name already exists.");
}

const EditClass = z.object({
  class_id: id,
  name: z.string().trim().min(2).max(40),
  next_class_id: z.union([id, z.literal("")]).transform((v) => v || null),
  is_terminal: z.string().optional(),
  sort_order: z.coerce.number().int().min(0).max(10000),
  status: z.enum(["active", "archived"]),
});

export async function updateClass(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const p = EditClass.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  const terminal = !!d.is_terminal;
  if (terminal && d.next_class_id) return { error: "A class students graduate from cannot also have a next class." };
  return run(me, async (tx, ip) => {
    const before = await one<Record<string, unknown>>(tx, sql`select name, next_class_id, is_terminal, sort_order, status from classes where id = ${d.class_id}`);
    if (!before) return { error: "Class not found." };
    await tx.execute(sql`update classes set name = ${d.name}, next_class_id = ${d.next_class_id}, is_terminal = ${terminal},
      sort_order = ${d.sort_order}, status = ${d.status} where id = ${d.class_id}`);
    const after: Record<string, unknown> = { name: d.name, next_class_id: d.next_class_id, is_terminal: terminal, sort_order: d.sort_order, status: d.status };
    const changes = Object.fromEntries(Object.entries(after).filter(([k, v]) => before[k] !== v).map(([k, v]) => [k, { from: before[k], to: v }]));
    if (Object.keys(changes).length) {
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "class.updated", entityType: "class", entityId: d.class_id,
        summary: `Updated class ${d.name} (${Object.keys(changes).join(", ")})`, changes, ip,
      });
    }
    return { ok: `${d.name} saved.` };
  }, "A class with that name already exists.");
}

const NewArm = z.object({
  class_id: id,
  name: z.string().trim().min(1, "Name the arm").max(20),
  capacity: z.union([z.coerce.number().int().min(1).max(200), z.literal("")]).transform((v) => (v === "" ? null : v)),
});

export async function addArm(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const p = NewArm.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  return run(me, async (tx, ip) => {
    const a = await one<{ id: number; class: string }>(tx, sql`
      insert into class_arms(school_id, class_id, name, capacity) values (${me.membership.schoolId}, ${p.data.class_id}, ${p.data.name}, ${p.data.capacity})
      returning id, (select name from classes where id = ${p.data.class_id}) as class`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "class_arm.created", entityType: "class_arm", entityId: a!.id,
      summary: `Added arm ${a!.class} ${p.data.name}`, ip,
    });
    return { ok: `Arm ${p.data.name} added.` };
  }, "That class already has an arm with this name.");
}

export async function setArmStatus(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const armId = id.parse(form.get("arm_id"));
  const status = z.enum(["active", "archived"]).parse(form.get("status"));
  return run(me, async (tx, ip) => {
    if (status === "archived") {
      const n = await one<{ n: number }>(tx, sql`select count(*)::int n from enrollments where class_arm_id = ${armId} and status = 'active'`);
      if (n!.n > 0) return { error: `This arm still has ${n!.n} student${n!.n === 1 ? "" : "s"}. Move them first.` };
    }
    const a = await one<{ label: string }>(tx, sql`
      update class_arms a set status = ${status} from classes c where a.id = ${armId} and c.id = a.class_id
      returning c.name || ' ' || a.name as label`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: status === "archived" ? "class_arm.archived" : "class_arm.restored",
      entityType: "class_arm", entityId: armId, summary: `${status === "archived" ? "Archived" : "Restored"} arm ${a?.label}`, ip,
    });
    return { ok: "Saved." };
  });
}

// ---------------------------------------------------------------------------
// Subjects
// ---------------------------------------------------------------------------
const NewSubject = z.object({
  name: z.string().trim().min(2, "Name the subject").max(80),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/, "Use a short code of 2 to 8 letters or digits, e.g. ENG"),
});

export async function createSubject(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const p = NewSubject.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  return run(me, async (tx, ip) => {
    const s = await one<{ id: number }>(tx, sql`insert into subjects(school_id, name, code) values (${me.membership.schoolId}, ${p.data.name}, ${p.data.code}) returning id`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "subject.created", entityType: "subject", entityId: s!.id,
      summary: `Added subject ${p.data.name} (${p.data.code})`, ip,
    });
    return { ok: `${p.data.name} added.` };
  }, "A subject with that name or code already exists.");
}

const EditSubject = NewSubject.extend({ subject_id: id, status: z.enum(["active", "archived"]) });

export async function updateSubject(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const p = EditSubject.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  return run(me, async (tx, ip) => {
    const before = await one<{ name: string; code: string; status: string }>(tx, sql`select name, code, status from subjects where id = ${d.subject_id}`);
    if (!before) return { error: "Subject not found." };
    await tx.execute(sql`update subjects set name = ${d.name}, code = ${d.code}, status = ${d.status} where id = ${d.subject_id}`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "subject.updated", entityType: "subject", entityId: d.subject_id,
      summary: `Updated subject ${d.name}`, changes: { before, after: { name: d.name, code: d.code, status: d.status } }, ip,
    });
    return { ok: "Subject saved." };
  }, "A subject with that name or code already exists.");
}

/** Replaces the subjects a class offers in a session. */
export async function saveClassSubjects(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const sessionId = id.parse(form.get("session_id"));
  const classId = id.parse(form.get("class_id"));
  const ids = (k: string) => form.getAll(k).map(parseId).filter((v): v is number => v !== null);
  const chosen = new Set(ids("subject"));
  const electives = new Set(ids("elective"));
  return run(me, async (tx, ip) => {
    const current = await rows<{ subject_id: number; is_core: boolean; name: string }>(tx, sql`
      select cs.subject_id, cs.is_core, s.name from class_subjects cs join subjects s on s.id = cs.subject_id
      where cs.session_id = ${sessionId} and cs.class_id = ${classId}`);
    const removed = current.filter((c) => !chosen.has(c.subject_id));
    if (removed.length) {
      const taught = await rows<{ name: string }>(tx, sql`
        select distinct s.name from subject_teacher_assignments sa join class_arms a on a.id = sa.class_arm_id
        join subjects s on s.id = sa.subject_id
        where sa.session_id = ${sessionId} and a.class_id = ${classId}
          and sa.subject_id in ${removed.map((r) => r.subject_id)}`);
      if (taught.length) return { error: `Remove the teacher assignment first for: ${taught.map((t) => t.name).join(", ")}.` };
      for (const r of removed) await tx.execute(sql`delete from class_subjects where session_id = ${sessionId} and class_id = ${classId} and subject_id = ${r.subject_id}`);
    }
    for (const sid of chosen) {
      await tx.execute(sql`
        insert into class_subjects(school_id, session_id, class_id, subject_id, is_core)
        values (${me.membership.schoolId}, ${sessionId}, ${classId}, ${sid}, ${!electives.has(sid)})
        on conflict (session_id, class_id, subject_id) do update set is_core = excluded.is_core`);
    }
    const info = await one<{ class: string; session: string }>(tx, sql`
      select c.name as class, s.name as session from classes c, academic_sessions s where c.id = ${classId} and s.id = ${sessionId}`);
    const added = [...chosen].filter((x) => !current.some((c) => c.subject_id === x)).length;
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "class_subjects.updated", entityType: "class", entityId: classId,
      summary: `Updated subjects for ${info?.class}, ${info?.session}: ${chosen.size} subjects (${added} added, ${removed.length} removed)`, ip,
    });
    return { ok: `Subjects for ${info?.class} saved.` };
  });
}

// ---------------------------------------------------------------------------
// Teacher assignments
// ---------------------------------------------------------------------------
const optId = z.union([id, z.literal("")]).transform((v) => v || null);

export async function assignClassTeacher(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const p = z.object({ session_id: id, arm_id: id, staff_id: optId }).safeParse(Object.fromEntries(form));
  if (!p.success) return { error: "Choose a teacher." };
  const d = p.data;
  return run(me, async (tx, ip) => {
    const arm = await one<{ label: string }>(tx, sql`select c.name || ' ' || a.name as label from class_arms a join classes c on c.id = a.class_id where a.id = ${d.arm_id}`);
    await tx.execute(sql`delete from class_teacher_assignments where session_id = ${d.session_id} and class_arm_id = ${d.arm_id}`);
    let who = "nobody";
    if (d.staff_id) {
      await tx.execute(sql`insert into class_teacher_assignments(school_id, session_id, class_arm_id, staff_id)
        values (${me.membership.schoolId}, ${d.session_id}, ${d.arm_id}, ${d.staff_id})`);
      who = (await one<{ n: string }>(tx, sql`select display_name n from app.staff_directory() where staff_id = ${d.staff_id}`))?.n ?? "a teacher";
    }
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "assignment.class_teacher", entityType: "class_arm", entityId: d.arm_id,
      summary: `Class teacher of ${arm?.label}: ${who}`, ip,
    });
    return { ok: `Class teacher of ${arm?.label} saved.` };
  });
}

export async function assignSubjectTeacher(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const p = z.object({ session_id: id, arm_id: id, subject_id: id, staff_id: optId }).safeParse(Object.fromEntries(form));
  if (!p.success) return { error: "Choose a teacher." };
  const d = p.data;
  return run(me, async (tx, ip) => {
    const info = await one<{ label: string; subject: string }>(tx, sql`
      select c.name || ' ' || a.name as label, (select name from subjects where id = ${d.subject_id}) as subject
      from class_arms a join classes c on c.id = a.class_id where a.id = ${d.arm_id}`);
    await tx.execute(sql`delete from subject_teacher_assignments where session_id = ${d.session_id} and class_arm_id = ${d.arm_id} and subject_id = ${d.subject_id}`);
    let who = "nobody";
    if (d.staff_id) {
      await tx.execute(sql`insert into subject_teacher_assignments(school_id, session_id, class_arm_id, subject_id, staff_id)
        values (${me.membership.schoolId}, ${d.session_id}, ${d.arm_id}, ${d.subject_id}, ${d.staff_id})`);
      who = (await one<{ n: string }>(tx, sql`select display_name n from app.staff_directory() where staff_id = ${d.staff_id}`))?.n ?? "a teacher";
    }
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "assignment.subject_teacher", entityType: "class_arm", entityId: d.arm_id,
      summary: `${info?.subject} teacher of ${info?.label}: ${who}`, ip,
    });
    return { ok: "Saved." };
  });
}
