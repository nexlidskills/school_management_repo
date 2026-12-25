"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseId, zId } from "@/lib/ids";
import { sql } from "drizzle-orm";
import { withContext, one, type Tx } from "@/lib/db";
import { contextOf, requestIp, requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal, zodErrors } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { formatPhone, normalizeEmail, normalizePhone } from "@/lib/identifiers";
import { provisionMember } from "@/lib/provision";
import { BLOOD_GROUPS, GENOTYPES, RELATIONSHIPS, studentName } from "@/lib/school";
import type { FormState } from "./auth";

const id = zId();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");
const txt = (max: number) => z.string().trim().max(max).optional().default("");
const opt = <T extends z.ZodTypeAny>(s: T) => z.union([s, z.literal("")]).optional().transform((v) => (v ? v : null));

async function manager() {
  return requireSchoolUser("students.manage");
}

async function run(me: SchoolUser, studentId: number | null, fn: (tx: Tx, ip: string | null) => Promise<FormState>, duplicate?: string): Promise<FormState> {
  if (!(await hasFeature(me, "academics"))) return { error: "Your school's plan does not include this feature." };
  const ip = await requestIp();
  try {
    const r = await withContext(contextOf(me), (tx) => fn(tx, ip));
    revalidatePath("/students");
    if (studentId) revalidatePath(`/students/${studentId}`);
    return r;
  } catch (e) {
    return dbRefusal(e, duplicate);
  }
}

async function nameOf(tx: Tx, studentId: number) {
  const s = await one<{ first_name: string; middle_name: string; last_name: string; admission_no: string }>(tx,
    sql`select first_name, middle_name, last_name, admission_no from students where id = ${studentId}`);
  return s ? `${studentName(s)} (${s.admission_no})` : "a student";
}

function contact(email: string, phone: string): { email: string | null; phone: string | null; error?: string } {
  const e = email ? normalizeEmail(email) : null;
  const p = phone ? normalizePhone(phone) : null;
  if (email && !e) return { email: null, phone: null, error: "Enter a valid email address." };
  if (phone && !p) return { email: null, phone: null, error: "Enter a valid phone number, e.g. 0803 555 0111." };
  if (!e && !p) return { email: null, phone: null, error: "Give the parent's phone number or email address." };
  return { email: e, phone: p };
}

// ---------------------------------------------------------------------------
// Admission
// ---------------------------------------------------------------------------
const Bio = z.object({
  first_name: z.string().trim().min(1, "Enter the first name").max(60),
  middle_name: txt(60),
  last_name: z.string().trim().min(1, "Enter the surname").max(60),
  gender: z.enum(["male", "female"], { message: "Choose the gender" }),
  date_of_birth: day,
  state_of_origin: txt(60),
  lga: txt(60),
  nationality: z.string().trim().max(60).optional().transform((v) => v || "Nigerian"),
  religion: txt(40),
  blood_group: opt(z.enum(BLOOD_GROUPS)),
  genotype: opt(z.enum(GENOTYPES)),
  medical_notes: txt(500),
  address: txt(200),
});

const Admission = Bio.extend({
  admitted_on: day,
  admission_no: txt(30),
  arm_id: zId("Choose the class"),
  guardian_mode: z.enum(["new", "existing"]),
  existing_guardian_id: z.string().optional().default("").transform(parseId),
  guardian_name: txt(120),
  guardian_relationship: z.enum(RELATIONSHIPS).optional().default("guardian"),
  guardian_phone: txt(40),
  guardian_email: txt(120),
  guardian_occupation: txt(80),
  portal_access: z.string().optional(),
  ec_name: txt(120),
  ec_relationship: txt(40),
  ec_phone: txt(40),
  prev_school: txt(120),
  prev_class: txt(40),
  prev_reason: txt(200),
});

export async function admitStudent(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = Admission.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  if (d.admitted_on < d.date_of_birth) return { fieldErrors: { admitted_on: "The admission date is before the date of birth." } };

  let guardian: { email: string | null; phone: string | null } = { email: null, phone: null };
  if (d.guardian_mode === "new") {
    if (d.guardian_name.length < 2) return { fieldErrors: { guardian_name: "Enter the parent or guardian's name." } };
    const c = contact(d.guardian_email, d.guardian_phone);
    if (c.error) return { fieldErrors: { guardian_phone: c.error } };
    guardian = c;
  } else if (!d.existing_guardian_id) {
    return { fieldErrors: { existing_guardian_id: "Choose the existing parent or guardian." } };
  }
  const ecPhone = d.ec_phone ? normalizePhone(d.ec_phone) : null;
  if (d.ec_phone && !ecPhone) return { fieldErrors: { ec_phone: "Enter a valid emergency contact phone number." } };

  return run(me, null, async (tx, ip): Promise<FormState> => {
    const session = await one<{ id: number; name: string }>(tx, sql`select id, name from academic_sessions where status = 'active'`);
    if (!session) return { error: "Set the current term (Classes and subjects → Sessions and terms) before admitting students." };
    const arm = await one<{ label: string }>(tx, sql`
      select c.name || ' ' || a.name as label from class_arms a join classes c on c.id = a.class_id
      where a.id = ${d.arm_id} and a.status = 'active'`);
    if (!arm) return { fieldErrors: { arm_id: "Choose an active class arm." } };

    const admissionNo = d.admission_no ||
      (await one<{ n: string }>(tx, sql`select app.next_number('admission', ${Number(d.admitted_on.slice(0, 4))}) as n`))!.n;

    // Family and guardian
    let familyId: number;
    let guardianId: number;
    let relationship: string = d.guardian_relationship;
    if (d.guardian_mode === "existing") {
      const g = await one<{ id: number; family_id: number | null; full_name: string }>(tx,
        sql`select id, family_id, full_name from guardians where id = ${d.existing_guardian_id}`);
      if (!g) return { fieldErrors: { existing_guardian_id: "That parent or guardian was not found." } };
      guardianId = g.id;
      familyId = g.family_id ?? (await one<{ id: number }>(tx, sql`
        insert into families(school_id, name, address) values (${me.membership.schoolId}, ${`${d.last_name} family`}, ${d.address}) returning id`))!.id;
      if (!g.family_id) await tx.execute(sql`update guardians set family_id = ${familyId} where id = ${g.id}`);
    } else {
      familyId = (await one<{ id: number }>(tx, sql`
        insert into families(school_id, name, address) values (${me.membership.schoolId}, ${`${d.last_name} family`}, ${d.address}) returning id`))!.id;
      guardianId = (await one<{ id: number }>(tx, sql`
        insert into guardians(school_id, family_id, full_name, phone, email, occupation, address)
        values (${me.membership.schoolId}, ${familyId}, ${d.guardian_name}, ${guardian.phone}, ${guardian.email}, ${d.guardian_occupation}, ${d.address})
        returning id`))!.id;
    }
    if (d.guardian_mode === "existing") relationship = d.guardian_relationship;

    const s = await one<{ id: number }>(tx, sql`
      insert into students(school_id, admission_no, first_name, middle_name, last_name, gender, date_of_birth, admitted_on,
        family_id, state_of_origin, lga, nationality, religion, blood_group, genotype, medical_notes, address)
      values (${me.membership.schoolId}, ${admissionNo}, ${d.first_name}, ${d.middle_name}, ${d.last_name}, ${d.gender},
        ${d.date_of_birth}, ${d.admitted_on}, ${familyId}, ${d.state_of_origin}, ${d.lga}, ${d.nationality}, ${d.religion},
        ${d.blood_group}, ${d.genotype}, ${d.medical_notes}, ${d.address})
      returning id`);
    const sid = s!.id;
    await tx.execute(sql`insert into student_guardians(school_id, student_id, guardian_id, relationship, is_primary)
      values (${me.membership.schoolId}, ${sid}, ${guardianId}, ${relationship}, true)`);
    await tx.execute(sql`insert into enrollments(school_id, student_id, session_id, class_arm_id, starts_on, created_by)
      values (${me.membership.schoolId}, ${sid}, ${session.id}, ${d.arm_id}, ${d.admitted_on}, ${me.userId})`);
    if (d.ec_name && ecPhone) {
      await tx.execute(sql`insert into emergency_contacts(school_id, student_id, full_name, relationship, phone)
        values (${me.membership.schoolId}, ${sid}, ${d.ec_name}, ${d.ec_relationship}, ${ecPhone})`);
    }
    if (d.prev_school) {
      await tx.execute(sql`insert into previous_schools(school_id, student_id, school_name, last_class, reason)
        values (${me.membership.schoolId}, ${sid}, ${d.prev_school}, ${d.prev_class}, ${d.prev_reason})`);
    }

    let secret: string | undefined;
    let portalNote = "";
    if (d.portal_access && d.guardian_mode === "new") {
      const r = await grantPortal(tx, me, guardianId);
      secret = r.secret;
      portalNote = r.note;
    }

    const name = studentName(d);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "student.admitted", entityType: "student", entityId: sid,
      summary: `Admitted ${name} (${admissionNo}) into ${arm.label}, ${session.name}`,
      changes: { admission_no: admissionNo, class_arm: arm.label, guardian: d.guardian_mode === "new" ? d.guardian_name : "existing" }, ip,
    });
    return { ok: `${name} admitted as ${admissionNo} into ${arm.label}.${portalNote}`, secret, id: sid };
  }, "That admission number is already in use.");
}

/** Gives a guardian a parent-portal login (new or linked) and records it. */
async function grantPortal(tx: Tx, me: SchoolUser, guardianId: number): Promise<{ secret?: string; note: string }> {
  const g = await one<{ full_name: string; email: string | null; phone: string | null; user_id: number | null }>(tx,
    sql`select full_name, email::text, phone, user_id from guardians where id = ${guardianId}`);
  if (!g) throw Object.assign(new Error("Guardian not found"), { code: "P0002" });
  if (g.user_id) return { note: ` ${g.full_name} already has parent-portal access.` };
  const r = await provisionMember(tx, me, { fullName: g.full_name, email: g.email, phone: g.phone, role: "parent" });
  await tx.execute(sql`update guardians set user_id = ${r.userId} where id = ${guardianId}`);
  await audit(tx, me, {
    schoolId: me.membership.schoolId, action: "guardian.portal_access", entityType: "guardian", entityId: guardianId,
    summary: `Gave ${g.full_name} parent-portal access${r.linkedExisting ? " (linked their existing Termly account)" : ""}`,
  });
  return {
    secret: r.secret,
    note: r.secret
      ? ` ${g.full_name} can sign in with ${g.email ?? formatPhone(g.phone)} and the temporary password below.`
      : ` ${g.full_name} already uses Termly and will see this child with their existing password.`,
  };
}

// ---------------------------------------------------------------------------
// Biodata and photo
// ---------------------------------------------------------------------------
// Imported students may have no date of birth yet, so it is optional when editing.
const EditBio = Bio.extend({ student_id: id, admitted_on: day, date_of_birth: opt(day) });

export async function updateStudent(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = EditBio.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const { student_id, ...d } = p.data;
  if (d.date_of_birth && d.admitted_on < d.date_of_birth) return { fieldErrors: { admitted_on: "The admission date is before the date of birth." } };
  return run(me, student_id, async (tx, ip) => {
    const before = await one<Record<string, unknown>>(tx, sql`select * from students where id = ${student_id}`);
    if (!before) return { error: "Student not found." };
    await tx.execute(sql`update students set first_name = ${d.first_name}, middle_name = ${d.middle_name}, last_name = ${d.last_name},
      gender = ${d.gender}, date_of_birth = ${d.date_of_birth}, admitted_on = ${d.admitted_on}, state_of_origin = ${d.state_of_origin},
      lga = ${d.lga}, nationality = ${d.nationality}, religion = ${d.religion}, blood_group = ${d.blood_group},
      genotype = ${d.genotype}, medical_notes = ${d.medical_notes}, address = ${d.address}
      where id = ${student_id}`);
    const changes = Object.fromEntries(
      Object.entries(d).filter(([k, v]) => (before[k] ?? null) !== (v ?? null)).map(([k, v]) => [k, { from: before[k], to: v }]),
    );
    if (Object.keys(changes).length) {
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "student.updated", entityType: "student", entityId: student_id,
        summary: `Updated ${await nameOf(tx, student_id)} (${Object.keys(changes).join(", ").replaceAll("_", " ")})`, changes, ip,
      });
    }
    return { ok: "Details saved." };
  });
}

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

export async function uploadPhoto(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const studentId = id.parse(form.get("student_id"));
  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a photo." };
  if (!PHOTO_TYPES.includes(file.type)) return { error: "Use a JPEG, PNG or WebP photo." };
  if (file.size > 512 * 1024) return { error: "The photo must be 512 KB or smaller. Crop or resize it first." };
  const data = Buffer.from(await file.arrayBuffer());
  return run(me, studentId, async (tx, ip) => {
    await tx.execute(sql`insert into student_photos(student_id, school_id, content_type, data) values (${studentId}, ${me.membership.schoolId}, ${file.type}, ${data})
      on conflict (student_id) do update set content_type = excluded.content_type, data = excluded.data, updated_at = now()`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "student.photo_updated", entityType: "student", entityId: studentId,
      summary: `Updated the photo of ${await nameOf(tx, studentId)}`, ip,
    });
    return { ok: "Photo saved." };
  });
}

// ---------------------------------------------------------------------------
// Guardians, emergency contacts and previous schools
// ---------------------------------------------------------------------------
const GuardianLink = z.object({
  student_id: id,
  mode: z.enum(["new", "existing"]),
  guardian_id: z.string().optional().default("").transform(parseId),
  full_name: txt(120),
  phone: txt(40),
  email: txt(120),
  occupation: txt(80),
  relationship: z.enum(RELATIONSHIPS),
  is_primary: z.string().optional(),
  portal_access: z.string().optional(),
});

export async function addGuardian(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = GuardianLink.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  let c: { email: string | null; phone: string | null } = { email: null, phone: null };
  if (d.mode === "new") {
    if (d.full_name.length < 2) return { error: "Enter the parent or guardian's name." };
    const r = contact(d.email, d.phone);
    if (r.error) return { error: r.error };
    c = r;
  } else if (!d.guardian_id) return { error: "Choose the parent or guardian." };

  return run(me, d.student_id, async (tx, ip) => {
    const st = await one<{ family_id: number | null; address: string; last_name: string }>(tx, sql`select family_id, address, last_name from students where id = ${d.student_id}`);
    if (!st) return { error: "Student not found." };
    let familyId = st.family_id;
    if (!familyId) {
      familyId = (await one<{ id: number }>(tx, sql`insert into families(school_id, name, address) values (${me.membership.schoolId}, ${`${st.last_name} family`}, ${st.address}) returning id`))!.id;
      await tx.execute(sql`update students set family_id = ${familyId} where id = ${d.student_id}`);
    }
    const guardianId = d.mode === "existing" && d.guardian_id ? d.guardian_id : (await one<{ id: number }>(tx, sql`
      insert into guardians(school_id, family_id, full_name, phone, email, occupation, address)
      values (${me.membership.schoolId}, ${familyId}, ${d.full_name}, ${c.phone}, ${c.email}, ${d.occupation}, ${st.address}) returning id`))!.id;
    if (d.is_primary) await tx.execute(sql`update student_guardians set is_primary = false where student_id = ${d.student_id}`);
    const hasPrimary = await one<{ n: number }>(tx, sql`select count(*)::int n from student_guardians where student_id = ${d.student_id} and is_primary`);
    await tx.execute(sql`insert into student_guardians(school_id, student_id, guardian_id, relationship, is_primary)
      values (${me.membership.schoolId}, ${d.student_id}, ${guardianId}, ${d.relationship}, ${!!d.is_primary || hasPrimary!.n === 0})`);
    const g = await one<{ full_name: string }>(tx, sql`select full_name from guardians where id = ${guardianId}`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "guardian.linked", entityType: "student", entityId: d.student_id,
      summary: `Linked ${g?.full_name} (${d.relationship}) to ${await nameOf(tx, d.student_id)}`, ip,
    });
    let extra: { secret?: string; note: string } = { note: "" };
    if (d.portal_access) extra = await grantPortal(tx, me, guardianId);
    return { ok: `${g?.full_name} linked.${extra.note}`, secret: extra.secret };
  }, "That parent or guardian is already linked to this student.");
}

export async function unlinkGuardian(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const studentId = id.parse(form.get("student_id"));
  const guardianId = id.parse(form.get("guardian_id"));
  return run(me, studentId, async (tx, ip) => {
    const n = await one<{ n: number }>(tx, sql`select count(*)::int n from student_guardians where student_id = ${studentId}`);
    if (n!.n <= 1) return { error: "A student must keep at least one parent or guardian. Add another one first." };
    const g = await one<{ full_name: string; was_primary: boolean }>(tx, sql`
      delete from student_guardians sg using guardians g
      where sg.student_id = ${studentId} and sg.guardian_id = ${guardianId} and g.id = sg.guardian_id
      returning g.full_name, sg.is_primary as was_primary`);
    if (g?.was_primary) {
      await tx.execute(sql`update student_guardians set is_primary = true
        where student_id = ${studentId} and guardian_id = (select guardian_id from student_guardians where student_id = ${studentId} limit 1)`);
    }
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "guardian.unlinked", entityType: "student", entityId: studentId,
      summary: `Removed ${g?.full_name} as a parent/guardian of ${await nameOf(tx, studentId)}`, ip,
    });
    return { ok: "Removed." };
  });
}

export async function givePortalAccess(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const guardianId = id.parse(form.get("guardian_id"));
  const studentId = parseId(form.get("student_id"));
  return run(me, studentId, async (tx) => {
    const r = await grantPortal(tx, me, guardianId);
    return { ok: r.note.trim(), secret: r.secret };
  }, "This person already has a parent account here.");
}

const Emergency = z.object({ student_id: id, full_name: z.string().trim().min(2, "Enter the contact's name").max(120), relationship: txt(40), phone: z.string().trim() });

export async function addEmergencyContact(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = Emergency.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const phone = normalizePhone(p.data.phone);
  if (!phone) return { error: "Enter a valid phone number, e.g. 0803 555 0111." };
  return run(me, p.data.student_id, async (tx, ip) => {
    await tx.execute(sql`insert into emergency_contacts(school_id, student_id, full_name, relationship, phone, priority)
      values (${me.membership.schoolId}, ${p.data.student_id}, ${p.data.full_name}, ${p.data.relationship}, ${phone},
              least(5, (select count(*) + 1 from emergency_contacts where student_id = ${p.data.student_id})))`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "student.emergency_contact_added", entityType: "student", entityId: p.data.student_id,
      summary: `Added emergency contact ${p.data.full_name} for ${await nameOf(tx, p.data.student_id)}`, ip,
    });
    return { ok: "Emergency contact added." };
  });
}

export async function removeEmergencyContact(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const contactId = id.parse(form.get("contact_id"));
  const studentId = id.parse(form.get("student_id"));
  return run(me, studentId, async (tx, ip) => {
    const c = await one<{ full_name: string }>(tx, sql`delete from emergency_contacts where id = ${contactId} and student_id = ${studentId} returning full_name`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "student.emergency_contact_removed", entityType: "student", entityId: studentId,
      summary: `Removed emergency contact ${c?.full_name} for ${await nameOf(tx, studentId)}`, ip,
    });
    return { ok: "Removed." };
  });
}

const Previous = z.object({ student_id: id, school_name: z.string().trim().min(2, "Enter the school's name").max(120), last_class: txt(40), left_on: opt(day), reason: txt(200) });

export async function addPreviousSchool(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = Previous.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  return run(me, d.student_id, async (tx, ip) => {
    await tx.execute(sql`insert into previous_schools(school_id, student_id, school_name, last_class, left_on, reason)
      values (${me.membership.schoolId}, ${d.student_id}, ${d.school_name}, ${d.last_class}, ${d.left_on}, ${d.reason})`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "student.previous_school_added", entityType: "student", entityId: d.student_id,
      summary: `Recorded previous school ${d.school_name} for ${await nameOf(tx, d.student_id)}`, ip,
    });
    return { ok: "Previous school recorded." };
  });
}

export async function removePreviousSchool(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const rowId = id.parse(form.get("row_id"));
  const studentId = id.parse(form.get("student_id"));
  return run(me, studentId, async (tx, ip) => {
    const r = await one<{ school_name: string }>(tx, sql`delete from previous_schools where id = ${rowId} and student_id = ${studentId} returning school_name`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "student.previous_school_removed", entityType: "student", entityId: studentId,
      summary: `Removed previous school ${r?.school_name} from ${await nameOf(tx, studentId)}`, ip,
    });
    return { ok: "Removed." };
  });
}

// ---------------------------------------------------------------------------
// Class placement and status
// ---------------------------------------------------------------------------
const Place = z.object({ student_id: id, arm_id: zId("Choose the class"), on: day, note: txt(200) });

/** Moves a student to another arm (or places an unplaced student) in the current session. */
export async function placeStudent(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = Place.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  return run(me, d.student_id, async (tx, ip) => {
    const st = await one<{ status: string }>(tx, sql`select status from students where id = ${d.student_id}`);
    if (st?.status !== "active") return { error: "Only active students can be placed in a class. Re-admit the student first." };
    const session = await one<{ id: number; name: string }>(tx, sql`select id, name from academic_sessions where status = 'active'`);
    if (!session) return { error: "There is no current session. Set the current term first." };
    const cur = await one<{ id: number; class_arm_id: number; starts_on: string; session_id: number }>(tx, sql`
      select id, class_arm_id, starts_on, session_id from enrollments where student_id = ${d.student_id} and status = 'active'`);
    if (cur?.class_arm_id === d.arm_id && cur.session_id === session.id) return { error: "The student is already in that class." };
    if (cur && d.on < cur.starts_on) return { error: `The date must be on or after ${cur.starts_on}, when the current placement began.` };
    const arm = await one<{ label: string }>(tx, sql`select c.name || ' ' || a.name label from class_arms a join classes c on c.id = a.class_id where a.id = ${d.arm_id} and a.status = 'active'`);
    if (!arm) return { error: "Choose an active class arm." };
    if (cur) {
      await tx.execute(sql`update enrollments set status = ${cur.session_id === session.id ? "moved" : "completed"}, ends_on = ${d.on}, note = ${d.note}
        where id = ${cur.id}`);
    }
    await tx.execute(sql`insert into enrollments(school_id, student_id, session_id, class_arm_id, starts_on, note, created_by)
      values (${me.membership.schoolId}, ${d.student_id}, ${session.id}, ${d.arm_id}, ${d.on}, ${d.note}, ${me.userId})`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: cur ? "student.moved" : "student.placed", entityType: "student", entityId: d.student_id,
      summary: `${cur ? "Moved" : "Placed"} ${await nameOf(tx, d.student_id)} ${cur ? "to" : "in"} ${arm.label}, ${session.name}`,
      changes: { note: d.note, on: d.on }, ip,
    });
    return { ok: `Now in ${arm.label}.` };
  });
}

const StatusChange = z.object({
  student_id: id,
  to: z.enum(["transferred", "withdrawn", "graduated"]),
  on: day,
  reason: txt(300),
  destination: txt(160),
});

const VERB: Record<string, string> = { transferred: "Transferred out", withdrawn: "Withdrew", graduated: "Graduated" };

export async function changeStudentStatus(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = StatusChange.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  if (d.to !== "graduated" && d.reason.length < 3) return { error: "Give the reason. It is kept in the student's history." };
  return run(me, d.student_id, async (tx, ip) => {
    await tx.execute(sql`select app.change_student_status(${d.student_id}, ${d.to}, ${d.on}, ${d.reason}, ${d.destination})`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: `student.${d.to}`, entityType: "student", entityId: d.student_id,
      summary: `${VERB[d.to]} ${await nameOf(tx, d.student_id)}${d.destination ? ` to ${d.destination}` : ""}`,
      changes: { on: d.on, reason: d.reason, destination: d.destination }, ip,
    });
    return { ok: "Status changed. The student's records and history are kept." };
  });
}

const Readmit = z.object({ student_id: id, arm_id: zId("Choose the class"), on: day, reason: z.string().trim().min(3, "Give the reason").max(300) });

export async function readmitStudent(_: FormState, form: FormData): Promise<FormState> {
  const me = await manager();
  const p = Readmit.safeParse(Object.fromEntries(form));
  if (!p.success) return zodErrors(p.error.issues);
  const d = p.data;
  return run(me, d.student_id, async (tx, ip) => {
    const session = await one<{ id: number; name: string }>(tx, sql`select id, name from academic_sessions where status = 'active'`);
    if (!session) return { error: "There is no current session. Set the current term first." };
    await tx.execute(sql`select app.change_student_status(${d.student_id}, 'active', ${d.on}, ${d.reason}, '')`);
    await tx.execute(sql`insert into enrollments(school_id, student_id, session_id, class_arm_id, starts_on, note, created_by)
      values (${me.membership.schoolId}, ${d.student_id}, ${session.id}, ${d.arm_id}, ${d.on}, ${d.reason}, ${me.userId})`);
    const arm = await one<{ label: string }>(tx, sql`select c.name || ' ' || a.name label from class_arms a join classes c on c.id = a.class_id where a.id = ${d.arm_id}`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "student.readmitted", entityType: "student", entityId: d.student_id,
      summary: `Re-admitted ${await nameOf(tx, d.student_id)} into ${arm?.label}`, changes: { on: d.on, reason: d.reason }, ip,
    });
    return { ok: `Re-admitted into ${arm?.label}.` };
  });
}
