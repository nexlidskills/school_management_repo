"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { notify } from "@/lib/push";
import { zId } from "@/lib/ids";
import { withContext, one, rows, type Tx } from "@/lib/db";
import { contextOf, requestIp, requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal, zodErrors } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { activeTerm, armStudentsOn, MARK_LABELS, MARKS, type Mark } from "@/lib/attendance";
import { studentName, staffName } from "@/lib/school";
import { formatDate } from "@/components/ui";
import type { FormState } from "./auth";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date");
const isMark = (v: unknown): v is Mark => typeof v === "string" && (MARKS as readonly string[]).includes(v);
const note = (v: FormDataEntryValue | null) => String(v ?? "").trim().slice(0, 200);

async function run(me: SchoolUser, fn: (tx: Tx, ip: string | null) => Promise<FormState>): Promise<FormState> {
  if (!(await hasFeature(me, "attendance"))) return { error: "Your school's plan does not include attendance." };
  const ip = await requestIp();
  try {
    const r = await withContext(contextOf(me), (tx) => fn(tx, ip));
    revalidatePath("/attendance", "layout");
    revalidatePath("/dashboard");
    return r;
  } catch (e) {
    return dbRefusal(e, "That has already been recorded.");
  }
}

function tally(marks: Mark[]) {
  return MARKS.map((m) => [m, marks.filter((x) => x === m).length] as const)
    .filter(([, n]) => n > 0).map(([m, n]) => `${n} ${MARK_LABELS[m].toLowerCase()}`).join(", ");
}

/**
 * Takes or corrects the register of one class arm for one day. Every student
 * who was in the arm that day must be marked. The database checks the day
 * (current term, not future, weekday, not a holiday) and that the person is
 * the class teacher or an administrator.
 */
export async function saveRegister(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("attendance.record");
  const p = z.object({ arm_id: zId("Choose the class"), date: day }).safeParse({ arm_id: form.get("arm_id"), date: form.get("date") });
  if (!p.success) return zodErrors(p.error.issues);
  const { arm_id: armId, date } = p.data;
  let push: { register: number; absent: number[] } | null = null;

  const r = await run(me, async (tx, ip) => {
    const term = await activeTerm(tx);
    if (!term) return { error: "There is no current term. An administrator sets it under Classes and subjects." };
    const students = await armStudentsOn(tx, armId, date);
    if (!students.length) return { error: "No students were in this class on that day." };
    const marks = new Map<number, { status: Mark; note: string }>();
    for (const s of students) {
      const status = form.get(`s_${s.id}`);
      if (!isMark(status)) return { error: `Choose a mark for ${studentName(s)}.` };
      marks.set(s.id, { status, note: note(form.get(`n_${s.id}`)) });
    }

    const reg = await one<{ id: number; created: boolean }>(tx, sql`
      insert into attendance_registers(school_id, term_id, class_arm_id, taken_on, taken_by, taken_by_name)
      values (${me.membership.schoolId}, ${term.id}, ${armId}, ${date}::date, ${me.userId}, ${me.fullName})
      on conflict (class_arm_id, taken_on) do update set updated_by = ${me.userId}
      returning id, (xmax = 0) as created`);
    if (!reg) return { error: "You are not allowed to take this register." };

    const before = new Map((await rows<{ student_id: number; status: Mark; note: string }>(tx, sql`
      select student_id, status, note from attendance_records where register_id = ${reg.id}`)).map((r) => [r.student_id, r]));
    const changes: string[] = [];
    // Parents are told once, when a child is first marked absent on this day.
    push = { register: reg.id, absent: students.filter((s) => marks.get(s.id)!.status === "absent" && before.get(s.id)?.status !== "absent").map((s) => s.id) };
    for (const s of students) {
      const m = marks.get(s.id)!;
      const old = before.get(s.id);
      if (old && old.status === m.status && old.note === m.note) continue;
      await tx.execute(sql`
        insert into attendance_records(school_id, register_id, student_id, status, note, updated_by)
        values (${me.membership.schoolId}, ${reg.id}, ${s.id}, ${m.status}, ${m.note}, ${me.userId})
        on conflict (register_id, student_id) do update set status = excluded.status, note = excluded.note, updated_by = excluded.updated_by`);
      if (old && old.status !== m.status) changes.push(`${studentName(s)}: ${MARK_LABELS[old.status]} → ${MARK_LABELS[m.status]}`);
    }

    const arm = (await one<{ label: string }>(tx, sql`
      select c.name || ' ' || a.name as label from class_arms a join classes c on c.id = a.class_id where a.id = ${armId}`))?.label ?? "the class";
    const summary = tally([...marks.values()].map((m) => m.status));
    if (reg.created || before.size === 0) {
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "attendance.register_taken", entityType: "attendance_register", entityId: reg.id,
        summary: `Took the register for ${arm}, ${formatDate(date)}: ${summary}`, ip,
      });
      return { ok: `Register for ${arm}, ${formatDate(date)} saved: ${summary}.` };
    }
    if (!changes.length && before.size === students.length) return { ok: "No changes to save." };
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "attendance.register_corrected", entityType: "attendance_register", entityId: reg.id,
      summary: `Corrected the register for ${arm}, ${formatDate(date)}${changes.length ? `: ${changes.join("; ")}` : " (notes or newly listed students)"}`,
      changes: changes.length ? { marks: changes } : null, ip,
    });
    return { ok: `Register for ${arm}, ${formatDate(date)} updated${changes.length ? ` (${changes.length} mark${changes.length === 1 ? "" : "s"} changed)` : ""}.` };
  });
  const sent = push as { register: number; absent: number[] } | null;
  if (r?.ok && sent?.absent.length) notify(me, "absent", sent.register, { date: formatDate(date) }, sent.absent);
  return r;
}

/** Records staff attendance for one day (administrators). */
export async function saveStaffAttendance(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("staff.manage");
  const p = day.safeParse(form.get("date"));
  if (!p.success) return { error: "Choose a valid date." };
  const date = p.data;
  return run(me, async (tx, ip) => {
    const term = await activeTerm(tx);
    if (!term) return { error: "There is no current term." };
    const staff = await rows<{ id: number; title: string; first_name: string; last_name: string }>(tx, sql`
      select id, title, first_name, last_name from staff
      where status <> 'exited' and (employed_on is null or employed_on <= ${date}::date) order by last_name, first_name`);
    const before = new Map((await rows<{ staff_id: number; status: Mark; note: string }>(tx, sql`
      select staff_id, status, note from staff_attendance where taken_on = ${date}::date`)).map((r) => [r.staff_id, r]));
    const all: Mark[] = [];
    const changes: string[] = [];
    for (const s of staff) {
      const status = form.get(`s_${s.id}`);
      if (!isMark(status)) return { error: `Choose a mark for ${staffName(s)}.` };
      all.push(status);
      const n = note(form.get(`n_${s.id}`));
      const old = before.get(s.id);
      if (old && old.status === status && old.note === n) continue;
      await tx.execute(sql`
        insert into staff_attendance(school_id, term_id, staff_id, taken_on, status, note, recorded_by)
        values (${me.membership.schoolId}, ${term.id}, ${s.id}, ${date}::date, ${status}, ${n}, ${me.userId})
        on conflict (staff_id, taken_on) do update set status = excluded.status, note = excluded.note, recorded_by = excluded.recorded_by`);
      if (old && old.status !== status) changes.push(`${staffName(s)}: ${MARK_LABELS[old.status]} → ${MARK_LABELS[status]}`);
    }
    await audit(tx, me, {
      schoolId: me.membership.schoolId,
      action: before.size ? "attendance.staff_corrected" : "attendance.staff_taken", entityType: "staff_attendance", entityId: date,
      summary: before.size
        ? `Corrected staff attendance for ${formatDate(date)}${changes.length ? `: ${changes.join("; ")}` : ""}`
        : `Recorded staff attendance for ${formatDate(date)}: ${tally(all)}`,
      ip,
    });
    return { ok: `Staff attendance for ${formatDate(date)} saved: ${tally(all)}.` };
  });
}

const Holiday = z.object({
  name: z.string().trim().min(2, "Name the holiday").max(80),
  starts_on: day,
  ends_on: z.union([day, z.literal("")]).optional(),
});

export async function addHoliday(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("academics.manage");
  const p = Holiday.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const ends = p.data.ends_on || p.data.starts_on;
  if (ends < p.data.starts_on) return { fieldErrors: { ends_on: "The last day is before the first day." } };
  return run(me, async (tx, ip) => {
    const h = await one<{ id: number }>(tx, sql`
      insert into school_holidays(school_id, name, starts_on, ends_on, created_by)
      values (${me.membership.schoolId}, ${p.data.name}, ${p.data.starts_on}::date, ${ends}::date, ${me.userId}) returning id`);
    const when = ends === p.data.starts_on ? formatDate(ends) : `${formatDate(p.data.starts_on)} to ${formatDate(ends)}`;
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "holiday.added", entityType: "school_holiday", entityId: h!.id,
      summary: `Added holiday ${p.data.name} (${when})`, ip,
    });
    return { ok: `${p.data.name} added.` };
  });
}

export async function removeHoliday(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("academics.manage");
  const id = zId().safeParse(form.get("holiday_id"));
  if (!id.success) return { error: "Holiday not found." };
  return run(me, async (tx, ip) => {
    const h = await one<{ name: string }>(tx, sql`delete from school_holidays where id = ${id.data} returning name`);
    if (!h) return { error: "Holiday not found." };
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "holiday.removed", entityType: "school_holiday", entityId: id.data,
      summary: `Removed holiday ${h.name}`, ip,
    });
    return { ok: `${h.name} removed.` };
  });
}

export async function setFlagPercent(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("academics.manage");
  const p = z.coerce.number().int().min(1, "Between 1 and 100").max(100, "Between 1 and 100").safeParse(form.get("percent"));
  if (!p.success) return { fieldErrors: { percent: "Enter a whole number between 1 and 100." } };
  return run(me, async (tx, ip) => {
    const old = await one<{ p: number }>(tx, sql`select attendance_flag_percent as p from schools where id = ${me.membership.schoolId}`);
    await tx.execute(sql`update schools set attendance_flag_percent = ${p.data} where id = ${me.membership.schoolId}`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "attendance.flag_changed", entityType: "school", entityId: me.membership.schoolId,
      summary: `Attendance flag changed from below ${old?.p}% to below ${p.data}%`, changes: { attendance_flag_percent: { from: old?.p, to: p.data } }, ip,
    });
    return { ok: `Students below ${p.data}% attendance will be flagged.` };
  });
}
