"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { notify } from "@/lib/push";
import readXlsxFile from "read-excel-file/node";
import { withContext, one, rows, type Tx } from "@/lib/db";
import { contextOf, requestIp, type SchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { parseId } from "@/lib/ids";
import { dbRefusal } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { parseCsv } from "@/lib/csv";
import { normalizeEmail, normalizePhone } from "@/lib/identifiers";
import { todayLagos } from "@/lib/school";
import { AI_MODEL, aiConfigured, aiErrorDetail, aiErrorMessage } from "@/lib/ai/client";
import { readStudentsWithAi, suggestGenders, type ImportInput } from "@/lib/ai/import";
import { flagDuplicates, importAccess } from "@/lib/import/access";
import {
  aiToRows, sheetAsText, sheetToRows, MAX_IMPORT_ROWS, type ArmOption, type ImportRow, type NameOrder,
} from "@/lib/import/students";

/** AI reads per school per day, so a mistake cannot run up the school's bill. */
const DAILY_AI_READS = 40;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export type ReadResult = { error?: string; rows?: ImportRow[]; message?: string };

const NO_ACCESS = "Only school administrators, bursars and class teachers can bring in class lists.";

async function logAi(me: SchoolUser, r: { ok: boolean; items: number; input: number; output: number; model: string; error?: unknown }) {
  await withContext(contextOf(me), (tx) => tx.execute(sql`
    insert into ai_requests(school_id, user_id, user_name, purpose, model, status, items, input_tokens, output_tokens, error)
    values (${me.membership.schoolId}, ${me.userId}, ${me.fullName}, 'records_import', ${r.model}, ${r.ok ? "ok" : "failed"},
            ${r.items}, ${r.input}, ${r.output}, ${r.error ? aiErrorDetail(r.error) : ""})`));
}

/** Whether the school may use the AI for imports now; an error message if not. */
async function aiAllowed(me: SchoolUser): Promise<string | null> {
  if (!(await hasFeature(me, "ai_assist"))) return "Reading photos needs the AI assistant, which your school's plan does not include.";
  if (!aiConfigured()) return "The AI assistant is not connected yet. Please ask Termly support.";
  const n = await withContext(contextOf(me), (tx) => one<{ n: number }>(tx, sql`
    select count(*)::int n from ai_requests where purpose = 'records_import' and created_at > now() - interval '1 day'`));
  if ((n?.n ?? 0) >= DAILY_AI_READS) return `The AI has read ${DAILY_AI_READS} files for your school today. Please continue tomorrow.`;
  return null;
}

/**
 * Reads one uploaded file (Excel, CSV or a photo) into rows for the person to
 * check. Nothing is saved here.
 */
export async function readStudentFile(form: FormData): Promise<ReadResult> {
  const acc = await importAccess();
  if (!acc) return { error: NO_ACCESS };
  const { me, arms } = acc;
  if (!(await hasFeature(me, "academics"))) return { error: "Your school's plan does not include this feature." };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file." };
  const defaultArmId = Number(form.get("arm_id")) || null;
  const order: NameOrder = form.get("order") === "first_name_first" ? "first_name_first" : "surname_first";
  if (defaultArmId && !arms.some((a) => a.id === defaultArmId)) return { error: acc.manager ? "Choose one of the school's classes." : "Choose your class." };
  if (!acc.manager && !defaultArmId) return { error: "Choose your class first." };
  const name = file.name.toLowerCase();
  const type = file.type;
  let out: ImportRow[] = [];
  let message = "";

  if ((IMAGE_TYPES as readonly string[]).includes(type)) {
    if (file.size > 2_500_000) return { error: "That photo is too large. Take it again, or use a smaller photo (2.5 MB at most)." };
    const blocked = await aiAllowed(me);
    if (blocked) return { error: blocked };
    const input: ImportInput = { kind: "image", mediaType: type as (typeof IMAGE_TYPES)[number], base64: Buffer.from(await file.arrayBuffer()).toString("base64") };
    try {
      const r = await readStudentsWithAi(input);
      out = aiToRows(r.students, { arms, defaultArmId });
      await logAi(me, { ok: true, items: out.length, input: r.inputTokens, output: r.outputTokens, model: r.model });
      message = `The AI read ${out.length} student(s) from ${file.name}. Check every row against the paper: handwriting can be misread.`;
    } catch (e) {
      await logAi(me, { ok: false, items: 0, input: 0, output: 0, model: AI_MODEL, error: e }).catch(() => {});
      return { error: aiErrorMessage(e) };
    }
  } else if (name.endsWith(".xlsx") || name.endsWith(".csv") || name.endsWith(".txt")) {
    if (file.size > 3_000_000) return { error: "That file is too large (3 MB at most). Split it into smaller files." };
    let sheets: { sheet: string; data: unknown[][] }[];
    try {
      sheets = name.endsWith(".xlsx")
        ? (await readXlsxFile(Buffer.from(await file.arrayBuffer()), { worker: false })).map((s) => ({ sheet: s.sheet, data: s.data as unknown[][] }))
        : [{ sheet: "", data: parseCsv(await file.text()) }];
    } catch {
      return { error: "That file could not be opened. Save it again from Excel as .xlsx or .csv and try again." };
    }
    let unread = 0;
    for (const s of sheets) {
      const r = sheetToRows(s.data, { arms, defaultArmId, order, sheetName: sheets.length > 1 ? s.sheet : undefined });
      if (r.found) out.push(...r.rows);
      else if (s.data.some((row) => row.some((c) => String(c ?? "").trim()))) unread++;
    }
    if (!out.length) {
      // Columns not recognised: the AI can read the sheet if the school has it.
      const blocked = await aiAllowed(me);
      if (blocked) return { error: `Termly could not find a name column. Put headings in the first row, such as Surname, First name, Gender, Date of birth, Class, Parent name, Parent phone (download the template), or ask for the AI assistant to read lists like this.` };
      const first = sheets.find((s) => s.data.length) ?? sheets[0];
      const text = sheetAsText(first.data);
      if (text.length > 120_000) return { error: "That sheet is too large for the AI to read at once. Split it into smaller files." };
      try {
        const r = await readStudentsWithAi({ kind: "table", text });
        out = aiToRows(r.students, { arms, defaultArmId });
        await logAi(me, { ok: true, items: out.length, input: r.inputTokens, output: r.outputTokens, model: r.model });
        message = `Termly did not recognise the columns, so the AI read the list: ${out.length} student(s). Check every row.`;
      } catch (e) {
        await logAi(me, { ok: false, items: 0, input: 0, output: 0, model: AI_MODEL, error: e }).catch(() => {});
        return { error: aiErrorMessage(e) };
      }
    } else {
      message = `Found ${out.length} student(s) in ${file.name}${unread ? ` (${unread} sheet(s) without a name column were skipped)` : ""}.`;
      // No gender column: suggest from first names only, if the school has the AI assistant.
      if (out.every((r) => !r.gender) && !(await aiAllowed(me))) {
        try {
          const g = await suggestGenders(out.map((r) => r.first_name));
          for (const r of out) {
            const v = g.map.get(r.first_name.trim().toLowerCase());
            if (v) { r.gender = v; r.gender_guessed = true; }
          }
          await logAi(me, { ok: true, items: g.map.size, input: g.inputTokens, output: g.outputTokens, model: g.model });
          message += " The list has no gender column, so the AI suggested genders from first names: check the highlighted ones.";
        } catch (e) {
          await logAi(me, { ok: false, items: 0, input: 0, output: 0, model: AI_MODEL, error: e }).catch(() => {});
        }
      }
    }
  } else if (name.endsWith(".xls")) {
    return { error: "Old Excel files (.xls) cannot be read. In Excel, choose File → Save As → Excel Workbook (.xlsx), then upload that." };
  } else if (name.endsWith(".heic") || type === "image/heic") {
    return { error: "This photo format (HEIC) cannot be read. On iPhone, choose Settings → Camera → Formats → Most Compatible, or take a screenshot of the photo." };
  } else {
    return { error: "Upload an Excel file (.xlsx), a CSV file, or a photo (JPEG or PNG)." };
  }

  if (out.length > MAX_IMPORT_ROWS) return { error: `That is ${out.length} students. Import at most ${MAX_IMPORT_ROWS} at a time: split the list.` };
  // A class teacher's list is for their class only.
  if (!acc.manager) for (const r of out) r.arm_id = defaultArmId;
  await flagDuplicates(me, out);
  return { rows: out, message };
}

// ---------------------------------------------------------------------------
// Saving the checked rows
// ---------------------------------------------------------------------------
export type SaveResult = { error?: string; rowErrors?: Record<string, string>; ok?: string; created?: number };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function check(r: ImportRow, armIds: Set<number>, today: string): string | null {
  if (!r.surname.trim() || r.surname.trim().length > 60) return "Enter the surname.";
  if (!r.first_name.trim() || r.first_name.trim().length > 60) return "Enter the first name.";
  if (r.middle_name.length > 60) return "The other names are too long.";
  if (r.gender !== "male" && r.gender !== "female") return "Choose the gender.";
  if (r.date_of_birth && (!DATE.test(r.date_of_birth) || r.date_of_birth > today || r.date_of_birth <= "1980-01-01")) return "Check the date of birth.";
  if (!r.arm_id || !armIds.has(r.arm_id)) return "Choose the class.";
  if (r.admission_no && (r.admission_no.trim().length < 2 || r.admission_no.length > 30)) return "Admission numbers are 2 to 30 characters.";
  if (r.parent_phone && !normalizePhone(r.parent_phone)) return "Check the parent's phone number (e.g. 0803 555 0111).";
  if (r.parent_email && !normalizeEmail(r.parent_email)) return "Check the parent's email address.";
  if (r.parent_name && r.parent_name.trim().length < 2) return "Enter the parent's full name.";
  return null;
}

type Clean = ImportRow & { arm_id: number | null };

/** Tidies and checks the rows; errors keyed by row. */
function validate(rowsJson: string, armIds: Set<number>, forceArm?: number): { error?: string; clean?: Clean[]; rowErrors?: Record<string, string> } {
  let list: ImportRow[];
  try {
    list = JSON.parse(rowsJson);
    if (!Array.isArray(list)) throw new Error();
  } catch {
    return { error: "The list could not be read. Please reload the page and try again." };
  }
  if (!list.length) return { error: "There are no students in the list." };
  if (list.length > MAX_IMPORT_ROWS) return { error: `At most ${MAX_IMPORT_ROWS} students at a time.` };
  const today = todayLagos();
  const rowErrors: Record<string, string> = {};
  const clean: Clean[] = list.map((r) => ({
    ...emptyish(r),
    surname: String(r.surname ?? "").trim(), first_name: String(r.first_name ?? "").trim(), middle_name: String(r.middle_name ?? "").trim(),
    admission_no: String(r.admission_no ?? "").trim(), parent_name: String(r.parent_name ?? "").trim(),
    parent_phone: String(r.parent_phone ?? "").trim(), parent_email: String(r.parent_email ?? "").trim(),
    date_of_birth: String(r.date_of_birth ?? "").trim(), arm_id: forceArm ?? (Number(r.arm_id) || null), key: String(r.key),
  }));
  for (const r of clean) {
    const e = check(r, armIds, today);
    if (e) rowErrors[r.key] = e;
  }
  const adms = clean.filter((r) => r.admission_no).map((r) => r.admission_no.toLowerCase());
  clean.forEach((r) => {
    if (r.admission_no && adms.filter((a) => a === r.admission_no.toLowerCase()).length > 1) rowErrors[r.key] ??= "This admission number is used twice in the list.";
  });
  if (Object.keys(rowErrors).length) return { error: `${Object.keys(rowErrors).length} row(s) need correcting first.`, rowErrors };
  return { clean };
}

/** Only the known fields of a row are kept (the list comes from the browser). */
function emptyish(r: ImportRow): ImportRow {
  return {
    key: String(r.key ?? ""), surname: "", first_name: "", middle_name: "",
    gender: r.gender === "male" || r.gender === "female" ? r.gender : "", gender_guessed: !!r.gender_guessed,
    date_of_birth: "", arm_id: null, class_text: String(r.class_text ?? "").slice(0, 60), admission_no: "",
    parent_name: "", parent_phone: "", parent_email: "",
    notes: Array.isArray(r.notes) ? r.notes.map((n) => String(n).slice(0, 300)).slice(0, 5) : [],
  };
}

/**
 * Creates the students in the current session, with families and enrolments,
 * inside the caller's transaction. Returns row errors instead when an
 * admission number is already taken.
 */
async function createStudents(tx: Tx, me: SchoolUser, clean: Clean[], arms: ArmOption[], source: string, ip: string | null, extra?: string):
  Promise<SaveResult & { sessionId?: number }> {
  const today = todayLagos();
  const rowErrors: Record<string, string> = {};
  const adms = clean.filter((r) => r.admission_no).map((r) => r.admission_no.toLowerCase());
  const session = await one<{ id: number; name: string; starts_on: string }>(tx, sql`
    select id, name, starts_on::text from academic_sessions where status = 'active'`);
  if (!session) return { error: "Set the current term (Classes and subjects → Sessions and terms) before importing students." };
  const taken = await rows<{ admission_no: string }>(tx, sql`
    select admission_no from students where lower(admission_no) in (select jsonb_array_elements_text(${JSON.stringify(adms)}::jsonb))`);
  if (taken.length) {
    const t = new Set(taken.map((x) => x.admission_no.toLowerCase()));
    for (const r of clean) if (r.admission_no && t.has(r.admission_no.toLowerCase())) rowErrors[r.key] = `Admission number ${r.admission_no} is already in use.`;
    return { error: "Some admission numbers are already in use.", rowErrors };
  }
  // Imported students are treated as admitted at the start of the current session (or today, if earlier).
  const admittedOn = session.starts_on < today ? session.starts_on : today;
  const families = new Map<string, { familyId: number; guardianId: number }>();
  const admissionNos: string[] = [];
  for (const r of clean) {
    const dob = r.date_of_birth || null;
    const admitted = dob && dob > admittedOn ? today : admittedOn;
    const admissionNo = r.admission_no ||
      (await one<{ n: string }>(tx, sql`select app.next_number('admission', ${Number(admitted.slice(0, 4))}) as n`))!.n;
    // A parent with the same phone or email is one family, in this list or already in the school.
    let fam: { familyId: number; guardianId: number } | null = null;
    const phone = r.parent_phone ? normalizePhone(r.parent_phone) : null;
    const email = r.parent_email ? normalizeEmail(r.parent_email) : null;
    if (phone || email) {
      const key = phone ?? email!;
      fam = families.get(key) ?? null;
      if (!fam) {
        const g = await one<{ id: number; family_id: number | null }>(tx, sql`
          select id, family_id from guardians where (${phone}::text is not null and phone = ${phone}) or (${email}::text is not null and email = ${email}) limit 1`);
        if (g) {
          const familyId = g.family_id ?? (await one<{ id: number }>(tx, sql`
            insert into families(school_id, name) values (${me.membership.schoolId}, ${`${r.surname} family`}) returning id`))!.id;
          if (!g.family_id) await tx.execute(sql`update guardians set family_id = ${familyId} where id = ${g.id}`);
          fam = { familyId, guardianId: g.id };
        } else {
          const familyId = (await one<{ id: number }>(tx, sql`
            insert into families(school_id, name) values (${me.membership.schoolId}, ${`${r.surname} family`}) returning id`))!.id;
          const guardianId = (await one<{ id: number }>(tx, sql`
            insert into guardians(school_id, family_id, full_name, phone, email)
            values (${me.membership.schoolId}, ${familyId}, ${r.parent_name || `Parent of ${r.first_name} ${r.surname}`}, ${phone}, ${email})
            returning id`))!.id;
          fam = { familyId, guardianId };
        }
        families.set(key, fam);
      }
    }
    const s = await one<{ id: number }>(tx, sql`
      insert into students(school_id, admission_no, first_name, middle_name, last_name, gender, date_of_birth, admitted_on, family_id)
      values (${me.membership.schoolId}, ${admissionNo}, ${r.first_name}, ${r.middle_name}, ${r.surname}, ${r.gender},
              ${dob}, ${admitted}, ${fam?.familyId ?? null})
      returning id`);
    if (fam) await tx.execute(sql`insert into student_guardians(school_id, student_id, guardian_id, relationship, is_primary)
      values (${me.membership.schoolId}, ${s!.id}, ${fam.guardianId}, 'guardian', true)`);
    await tx.execute(sql`insert into enrollments(school_id, student_id, session_id, class_arm_id, starts_on, created_by)
      values (${me.membership.schoolId}, ${s!.id}, ${session.id}, ${r.arm_id}, ${admitted}, ${me.userId})`);
    admissionNos.push(admissionNo);
  }
  const byClass = new Map<string, number>();
  for (const r of clean) {
    const l = arms.find((a) => a.id === r.arm_id)!.label;
    byClass.set(l, (byClass.get(l) ?? 0) + 1);
  }
  const classes = [...byClass].map(([l, n]) => `${l}: ${n}`).join(", ");
  await audit(tx, me, {
    schoolId: me.membership.schoolId, action: "students.imported", entityType: "student", entityId: null,
    summary: `Imported ${clean.length} student(s) from ${source.slice(0, 80) || "a list"} (${classes}), ${session.name}${extra ? `; ${extra}` : ""}`,
    changes: { admission_numbers: admissionNos, families: families.size, without_date_of_birth: clean.filter((r) => !r.date_of_birth).length }, ip,
  });
  return { ok: `Imported ${clean.length} student(s): ${classes}.`, created: clean.length, sessionId: session.id };
}

/** Saves the checked rows as students, all together or none. Administrators and bursars. */
export async function importStudents(rowsJson: string, source: string): Promise<SaveResult> {
  const acc = await importAccess();
  if (!acc?.manager) return { error: "Only school administrators and bursars can import students directly. Send the list for approval instead." };
  const { me, arms } = acc;
  if (!(await hasFeature(me, "academics"))) return { error: "Your school's plan does not include this feature." };
  const v = validate(rowsJson, new Set(arms.map((a) => a.id)));
  if (!v.clean) return { error: v.error, rowErrors: v.rowErrors };
  const ip = await requestIp();
  try {
    const res = await withContext(contextOf(me), (tx) => createStudents(tx, me, v.clean!, arms, source, ip));
    revalidatePath("/students");
    return res;
  } catch (e) {
    const r = dbRefusal(e, "An admission number is already in use.");
    return { error: r?.error ?? "The students could not be saved." };
  }
}

// ---------------------------------------------------------------------------
// Class lists sent for approval
// ---------------------------------------------------------------------------
const listLabel = (arms: ArmOption[], id: number) => arms.find((a) => a.id === id)?.label ?? "the class";

/** A class teacher (or anyone who may bring in lists) sends one class's list for approval. */
export async function submitClassList(rowsJson: string, source: string, armIdRaw: number, note: string): Promise<SaveResult & { id?: number }> {
  const acc = await importAccess();
  if (!acc) return { error: NO_ACCESS };
  const { me, arms } = acc;
  if (!(await hasFeature(me, "academics"))) return { error: "Your school's plan does not include this feature." };
  const armId = Number(armIdRaw);
  if (!arms.some((a) => a.id === armId)) return { error: "Choose your class." };
  const v = validate(rowsJson, new Set([armId]), armId);
  if (!v.clean) return { error: v.error, rowErrors: v.rowErrors };
  const ip = await requestIp();
  try {
    const id = await withContext(contextOf(me), async (tx) => {
      const session = await one<{ id: number; name: string }>(tx, sql`select id, name from academic_sessions where status = 'active'`);
      if (!session) return null;
      const r = await one<{ id: number }>(tx, sql`
        insert into class_list_submissions(school_id, session_id, class_arm_id, rows, student_count, source, note, submitted_by)
        values (${me.membership.schoolId}, ${session.id}, ${armId}, ${JSON.stringify(v.clean)}::jsonb, ${v.clean!.length},
                ${source.slice(0, 300)}, ${note.trim().slice(0, 500)}, ${me.userId})
        returning id`);
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "class_list.submitted", entityType: "class_list", entityId: r!.id,
        summary: `Sent the ${listLabel(arms, armId)} class list (${v.clean!.length} student(s)) for approval, ${session.name}`, ip,
      });
      return r!.id;
    });
    if (!id) return { error: "The school has not set the current term yet. Ask the school administrator." };
    notify(me, "class_list_pending", id, { id: String(id), teacher: me.fullName, count: String(v.clean.length), arm: listLabel(arms, armId) });
    revalidatePath("/students/import");
    revalidatePath("/dashboard");
    return { ok: `Sent ${v.clean.length} student(s) for approval. You will see here when it is approved.`, id };
  } catch (e) {
    const r = dbRefusal(e, "The list could not be sent.");
    return { error: r?.error ?? "The list could not be sent." };
  }
}

type ListRow = { id: number; class_arm_id: number; session_id: number; status: string; submitted_by: number; submitted_by_name: string; student_count: number };

async function loadList(tx: Tx, id: number) {
  return one<ListRow>(tx, sql`
    select id, class_arm_id, session_id, status, submitted_by, submitted_by_name, student_count
    from class_list_submissions where id = ${id} for update`);
}

/** Corrects a waiting list: its sender, or an administrator or bursar. */
export async function updateClassList(idRaw: number, rowsJson: string): Promise<SaveResult> {
  const acc = await importAccess();
  const id = parseId(String(idRaw));
  if (!acc || !id) return { error: NO_ACCESS };
  const { me } = acc;
  try {
    const res = await withContext(contextOf(me), async (tx): Promise<SaveResult> => {
      const l = await loadList(tx, id);
      if (!l || l.status !== "pending") return { error: "This list is no longer waiting for approval." };
      if (!acc.manager && l.submitted_by !== me.userId) return { error: "Only the teacher who sent this list can change it." };
      const v = validate(rowsJson, new Set([l.class_arm_id]), l.class_arm_id);
      if (!v.clean) return { error: v.error, rowErrors: v.rowErrors };
      await tx.execute(sql`update class_list_submissions set rows = ${JSON.stringify(v.clean)}::jsonb, student_count = ${v.clean.length} where id = ${id}`);
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "class_list.edited", entityType: "class_list", entityId: id,
        summary: `Corrected the class list sent by ${l.submitted_by_name} (now ${v.clean.length} student(s))`, ip: await requestIp(),
      });
      return { ok: "Changes saved. The list is still waiting for approval." };
    });
    revalidatePath(`/students/import/lists/${id}`);
    return res;
  } catch (e) {
    const r = dbRefusal(e, "The list could not be saved.");
    return { error: r?.error ?? "The list could not be saved." };
  }
}

/** The sender takes back a waiting list. */
export async function withdrawClassList(idRaw: number): Promise<SaveResult> {
  const acc = await importAccess();
  const id = parseId(String(idRaw));
  if (!acc || !id) return { error: NO_ACCESS };
  const { me } = acc;
  try {
    const res = await withContext(contextOf(me), async (tx): Promise<SaveResult> => {
      const l = await loadList(tx, id);
      if (!l || l.status !== "pending") return { error: "This list is no longer waiting for approval." };
      if (l.submitted_by !== me.userId) return { error: "Only the person who sent this list can withdraw it." };
      await tx.execute(sql`update class_list_submissions set status = 'withdrawn' where id = ${id}`);
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "class_list.withdrawn", entityType: "class_list", entityId: id,
        summary: `Withdrew a class list of ${l.student_count} student(s)`, ip: await requestIp(),
      });
      return { ok: "The list was withdrawn. Nothing was saved." };
    });
    revalidatePath("/students/import");
    return res;
  } catch (e) {
    const r = dbRefusal(e, "The list could not be withdrawn.");
    return { error: r?.error ?? "The list could not be withdrawn." };
  }
}

/** An administrator or bursar approves a waiting list: the students are created there and then. */
export async function approveClassList(idRaw: number, rowsJson: string): Promise<SaveResult> {
  const acc = await importAccess();
  const id = parseId(String(idRaw));
  if (!acc?.manager || !id) return { error: "Only school administrators and bursars can approve class lists." };
  const { me, arms } = acc;
  if (!(await hasFeature(me, "academics"))) return { error: "Your school's plan does not include this feature." };
  const ip = await requestIp();
  let decided: { arm: string; count: string } | null = null;
  try {
    const res = await withContext(contextOf(me), async (tx): Promise<SaveResult> => {
      const l = await loadList(tx, id);
      if (!l || l.status !== "pending") return { error: "This list is no longer waiting for approval." };
      const active = await one<{ id: number }>(tx, sql`select id from academic_sessions where status = 'active'`);
      if (active?.id !== l.session_id) return { error: "This list was sent for an earlier session. Reject it and ask the teacher to send it again." };
      const v = validate(rowsJson, new Set([l.class_arm_id]), l.class_arm_id);
      if (!v.clean) return { error: v.error, rowErrors: v.rowErrors };
      const made = await createStudents(tx, me, v.clean, arms, "a class list", ip, `sent by ${l.submitted_by_name}, approved by ${me.fullName}`);
      if (!made.ok) return made;
      await tx.execute(sql`update class_list_submissions set rows = ${JSON.stringify(v.clean)}::jsonb, student_count = ${v.clean.length}, status = 'approved' where id = ${id}`);
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "class_list.approved", entityType: "class_list", entityId: id,
        summary: `Approved the ${listLabel(arms, l.class_arm_id)} class list sent by ${l.submitted_by_name}: ${v.clean.length} student(s) admitted`, ip,
      });
      decided = { arm: listLabel(arms, l.class_arm_id), count: String(v.clean.length) };
      return { ok: `Approved. ${v.clean.length} student(s) were admitted into ${listLabel(arms, l.class_arm_id)}.`, created: v.clean.length };
    });
    const d = decided as { arm: string; count: string } | null;
    if (res.ok && d) notify(me, "class_list_decided", id, { id: String(id), approved: "1", ...d });
    revalidatePath("/students");
    revalidatePath("/dashboard");
    return res;
  } catch (e) {
    const r = dbRefusal(e, "An admission number is already in use.");
    return { error: r?.error ?? "The students could not be saved." };
  }
}

/** An administrator or bursar sends a list back, with the reason. */
export async function rejectClassList(idRaw: number, reason: string): Promise<SaveResult> {
  const acc = await importAccess();
  const id = parseId(String(idRaw));
  if (!acc?.manager || !id) return { error: "Only school administrators and bursars can reject class lists." };
  const why = String(reason ?? "").trim();
  if (why.length < 3) return { error: "Say why, so the teacher can correct it." };
  const { me, arms } = acc;
  let armLabel = "";
  try {
    const res = await withContext(contextOf(me), async (tx): Promise<SaveResult> => {
      const l = await loadList(tx, id);
      if (!l || l.status !== "pending") return { error: "This list is no longer waiting for approval." };
      armLabel = listLabel(arms, l.class_arm_id);
      await tx.execute(sql`update class_list_submissions set status = 'rejected', review_note = ${why.slice(0, 500)} where id = ${id}`);
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "class_list.rejected", entityType: "class_list", entityId: id,
        summary: `Sent back the class list from ${l.submitted_by_name}: ${why.slice(0, 120)}`, ip: await requestIp(),
      });
      return { ok: "The list was sent back to the teacher. Nothing was saved." };
    });
    if (res.ok) notify(me, "class_list_decided", id, { id: String(id), approved: "0", arm: armLabel, note: why });
    revalidatePath("/students/import");
    revalidatePath("/dashboard");
    return res;
  } catch (e) {
    const r = dbRefusal(e, "The list could not be rejected.");
    return { error: r?.error ?? "The list could not be rejected." };
  }
}
