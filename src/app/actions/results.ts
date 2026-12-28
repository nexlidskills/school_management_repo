"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { notify } from "@/lib/push";
import { zId } from "@/lib/ids";
import { withContext, one, rows, type Tx } from "@/lib/db";
import { contextOf, requestIp, requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { LEVELS, LEVEL_LABELS, studentName } from "@/lib/school";
import {
  batchById, resultStudents, sheetById, sheetScores, termComponents, SKILL_RATINGS, BATCH_STATUS, type Component,
} from "@/lib/results";
import { parseCsv } from "@/lib/csv";
import type { FormState } from "./auth";

async function run(me: SchoolUser, fn: (tx: Tx, ip: string | null) => Promise<FormState>): Promise<FormState> {
  if (!(await hasFeature(me, "results"))) return { error: "Your school's plan does not include results." };
  const ip = await requestIp();
  try {
    const r = await withContext(contextOf(me), (tx) => fn(tx, ip));
    revalidatePath("/results", "layout");
    revalidatePath("/dashboard");
    return r;
  } catch (e) {
    return dbRefusal(e, "That already exists.");
  }
}

/** Results staff: teachers and administrators (never bursars or parents). */
async function resultsUser() {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "scores.enter")) {
    redirect("/dashboard");
  }
  return me;
}

// ---------------------------------------------------------------------------
// Starting a class's results and a subject's score sheet
// ---------------------------------------------------------------------------
export async function startClassResults(_: FormState, form: FormData): Promise<FormState> {
  const me = await resultsUser();
  const p = z.object({ term_id: zId(), arm_id: zId() }).safeParse(Object.fromEntries(form));
  if (!p.success) return { error: "Choose a class and term." };
  const r = await run(me, async (tx) => {
    const id = (await one<{ id: number }>(tx, sql`select app.open_class_results(${p.data.term_id}, ${p.data.arm_id}) as id`))!.id;
    return { ok: "Opened.", id };
  });
  if (r?.id) redirect(`/results/class/${r.id}`);
  return r;
}

export async function startScoreSheet(_: FormState, form: FormData): Promise<FormState> {
  const me = await resultsUser();
  const p = z.object({ term_id: zId(), arm_id: zId(), subject_id: zId() }).safeParse(Object.fromEntries(form));
  if (!p.success) return { error: "Choose a class and subject." };
  const r = await run(me, async (tx) => {
    const id = (await one<{ id: number }>(tx, sql`
      select app.open_score_sheet(${p.data.term_id}, ${p.data.arm_id}, ${p.data.subject_id}) as id`))!.id;
    return { ok: "Opened.", id };
  });
  if (r?.id) redirect(`/results/sheet/${r.id}`);
  return r;
}

// ---------------------------------------------------------------------------
// Scores
// ---------------------------------------------------------------------------
type Planned = { studentId: number; componentId: number; score: number | null };

function parseScore(raw: string, c: Component): number | null | string {
  const v = raw.trim();
  if (v === "") return null;
  if (!/^\d{1,3}(\.\d)?$/.test(v)) return `"${v}" is not a valid score for ${c.short_name} (whole numbers or one decimal place).`;
  const n = Number(v);
  if (n > c.max_score) return `${c.short_name} is out of ${c.max_score}, so ${v} is too high.`;
  return n;
}

/**
 * Writes the planned scores (null = clear) and audits what changed. The
 * database refuses anything the person may not do (wrong teacher, locked
 * sheet, student not in the class, score above the maximum).
 */
async function applyScores(tx: Tx, me: SchoolUser, ip: string | null, sheetId: number, planned: Planned[], how: string) {
  const sheet = (await sheetById(tx, sheetId))!;
  const before = await sheetScores(tx, sheetId);
  const comps = await termComponents(tx, sheet.config_id);
  const students = new Map((await resultStudents(tx, sheet.term_id, sheet.class_arm_id)).map((s) => [s.id, s]));
  const changes: string[] = [];
  let added = 0;
  for (const p of planned) {
    const key = `${p.studentId}:${p.componentId}`;
    const old = before.get(key);
    if (old === p.score || (old === undefined && p.score === null)) continue;
    if (p.score === null) {
      await tx.execute(sql`delete from scores where sheet_id = ${sheetId} and student_id = ${p.studentId} and component_id = ${p.componentId}`);
    } else {
      await tx.execute(sql`
        insert into scores(school_id, sheet_id, student_id, component_id, score, updated_by)
        values (${me.membership.schoolId}, ${sheetId}, ${p.studentId}, ${p.componentId}, ${p.score}, ${me.userId})
        on conflict (sheet_id, student_id, component_id) do update set score = excluded.score`);
    }
    if (old === undefined) added++;
    else {
      const s = students.get(p.studentId);
      const c = comps.find((x) => x.id === p.componentId);
      changes.push(`${s ? studentName(s) : p.studentId} ${c?.short_name}: ${old} → ${p.score ?? "cleared"}`);
    }
  }
  if (added || changes.length) {
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "scores.saved", entityType: "score_sheet", entityId: sheetId,
      summary: `${how} ${sheet.subject} scores for ${sheet.label} (${sheet.term_name}, ${sheet.session}): `
        + [added ? `${added} entered` : "", changes.length ? `${changes.length} changed` : ""].filter(Boolean).join(", "),
      changes: changes.length ? { scores: changes } : null, ip,
    });
  }
  return { added, changed: changes.length };
}

export async function saveScores(_: FormState, form: FormData): Promise<FormState> {
  const me = await resultsUser();
  const id = zId().safeParse(form.get("sheet_id"));
  if (!id.success) return { error: "Score sheet not found." };
  const submit = form.get("intent") === "submit";
  const r = await run(me, async (tx, ip) => {
    const sheet = await sheetById(tx, id.data);
    if (!sheet) return { error: "Score sheet not found." };
    if (!sheet.can_enter) return { error: "Only the subject teacher or an administrator can enter these scores." };
    const comps = await termComponents(tx, sheet.config_id);
    const students = await resultStudents(tx, sheet.term_id, sheet.class_arm_id);
    const planned: Planned[] = [];
    for (const s of students) {
      for (const c of comps) {
        const raw = form.get(`sc_${s.id}_${c.id}`);
        if (raw === null) continue;
        const v = parseScore(String(raw), c);
        if (typeof v === "string") return { error: `${studentName(s)}: ${v}` };
        planned.push({ studentId: s.id, componentId: c.id, score: v });
      }
    }
    const r = await applyScores(tx, me, ip, sheet.id, planned, "Saved");
    if (submit) {
      await tx.execute(sql`select app.submit_score_sheet(${sheet.id})`);
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "scores.submitted", entityType: "score_sheet", entityId: sheet.id,
        summary: `Submitted ${sheet.subject} scores for ${sheet.label} to the class teacher`, ip,
      });
      return { ok: `${sheet.subject} scores submitted to the class teacher for review.`, id: sheet.id };
    }
    return { ok: r.added || r.changed ? `Saved (${r.added} entered, ${r.changed} changed).` : "No changes to save." };
  });
  // The form disappears once the sheet is locked, so confirm on the page itself.
  if (submit && r?.id) redirect(`/results/sheet/${r.id}?done=submitted`);
  return r;
}

/**
 * Imports scores from a CSV file with an "Admission No" column and one column
 * per assessment component (CA1, CA2, Exam …), as downloaded from the sheet.
 * Empty cells leave the existing score as it is.
 */
export async function importScores(_: FormState, form: FormData): Promise<FormState> {
  const me = await resultsUser();
  const id = zId().safeParse(form.get("sheet_id"));
  if (!id.success) return { error: "Score sheet not found." };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file to import." };
  if (file.size > 200_000) return { error: "That file is too large for a score sheet (200 KB at most)." };
  const table = parseCsv(await file.text());
  if (table.length < 2) return { error: "The file has no score rows." };
  return run(me, async (tx, ip) => {
    const sheet = await sheetById(tx, id.data);
    if (!sheet) return { error: "Score sheet not found." };
    if (!sheet.can_enter) return { error: "Only the subject teacher or an administrator can enter these scores." };
    const comps = await termComponents(tx, sheet.config_id);
    const header = table[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
    const admCol = header.findIndex((h) => h === "admissionno" || h === "admissionnumber" || h === "admno");
    if (admCol < 0) return { error: 'The first row must have an "Admission No" column.' };
    const cols = comps.map((c) => ({ c, i: header.indexOf(c.short_name.toLowerCase().replace(/[^a-z0-9]/g, "")) }));
    if (cols.every((x) => x.i < 0)) return { error: `No score columns found. Use the column names ${comps.map((c) => c.short_name).join(", ")}.` };
    const byAdm = new Map((await resultStudents(tx, sheet.term_id, sheet.class_arm_id)).map((s) => [s.admission_no.toUpperCase(), s]));
    const planned: Planned[] = [];
    const unknown: string[] = [];
    for (const [n, row] of table.slice(1).entries()) {
      const adm = (row[admCol] ?? "").toUpperCase();
      if (!adm) continue;
      const s = byAdm.get(adm);
      if (!s) { unknown.push(row[admCol]); continue; }
      for (const { c, i } of cols) {
        if (i < 0 || !(row[i] ?? "").trim()) continue;
        const v = parseScore(row[i], c);
        if (typeof v === "string") return { error: `Row ${n + 2} (${studentName(s)}): ${v}` };
        planned.push({ studentId: s.id, componentId: c.id, score: v });
      }
    }
    if (unknown.length) return { error: `These admission numbers are not in ${sheet.label} this term: ${unknown.slice(0, 8).join(", ")}${unknown.length > 8 ? " …" : ""}. Nothing was imported.` };
    const r = await applyScores(tx, me, ip, sheet.id, planned, "Imported");
    return { ok: `Imported: ${r.added} scores entered, ${r.changed} changed. Check them, then submit when ready.` };
  });
}

/** Class teacher (or administrator) accepts a submitted sheet or returns it with a reason. */
export async function reviewSheet(_: FormState, form: FormData): Promise<FormState> {
  const me = await resultsUser();
  const id = zId().safeParse(form.get("sheet_id"));
  if (!id.success) return { error: "Score sheet not found." };
  const accept = form.get("decision") === "accept";
  const reason = String(form.get("reason") ?? "").trim().slice(0, 300);
  let returned: { subject: string; arm: string } | null = null;
  const r = await run(me, async (tx, ip) => {
    const sheet = await sheetById(tx, id.data);
    if (!sheet) return { error: "Score sheet not found." };
    await tx.execute(sql`select app.review_score_sheet(${sheet.id}, ${accept}, ${reason})`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: accept ? "scores.accepted" : "scores.returned", entityType: "score_sheet", entityId: sheet.id,
      summary: accept
        ? `Accepted ${sheet.subject} scores for ${sheet.label}`
        : `Returned ${sheet.subject} scores for ${sheet.label} to the subject teacher: ${reason}`,
      ip,
    });
    if (!accept) returned = { subject: sheet.subject, arm: sheet.label };
    return { ok: accept ? `${sheet.subject} accepted.` : `${sheet.subject} returned to the subject teacher.`, id: sheet.id };
  });
  const back = returned as { subject: string; arm: string } | null;
  if (r?.id && back) notify(me, "sheet_returned", r.id, { id: String(r.id), ...back, note: reason });
  if (r?.id) redirect(`/results/sheet/${r.id}?done=${accept ? "accepted" : "returned"}`);
  return r;
}

// ---------------------------------------------------------------------------
// Comments and ratings
// ---------------------------------------------------------------------------
export async function saveClassReports(_: FormState, form: FormData): Promise<FormState> {
  const me = await resultsUser();
  const id = zId().safeParse(form.get("batch_id"));
  if (!id.success) return { error: "Class results not found." };
  return run(me, async (tx, ip) => {
    const b = await batchById(tx, id.data);
    if (!b) return { error: "Class results not found." };
    const isAdmin = me.membership.role === "school_admin";
    const ctOk = (isAdmin || b.is_class_teacher) && b.status === "in_progress";
    const pcOk = isAdmin && (b.status === "in_progress" || b.status === "submitted");
    if (!ctOk && !pcOk) return { error: "These results are locked, or you are not their class teacher." };
    const reports = await rows<{ student_id: number; class_teacher_comment: string; principal_comment: string }>(tx, sql`
      select student_id, class_teacher_comment, principal_comment from student_term_reports where batch_id = ${b.id}`);
    const drafts = new Map((await rows<{ k: string; body: string }>(tx, sql`
      select kind || ':' || student_id as k, body from ai_comment_drafts where batch_id = ${b.id}`)).map((x) => [x.k, x.body]));
    let comments = 0, ratings = 0, fromAi = 0, aiEdited = 0;
    const tally = (kind: string, studentId: number, text: string) => {
      const d = drafts.get(`${kind}:${studentId}`);
      if (d === undefined || !text) return;
      if (d === text) fromAi++; else aiEdited++;
    };
    for (const r of reports) {
      const ct = form.get(`ct_${r.student_id}`);
      const pc = form.get(`pc_${r.student_id}`);
      const newCt = ctOk && ct !== null ? String(ct).trim().slice(0, 400) : r.class_teacher_comment;
      const newPc = pcOk && pc !== null ? String(pc).trim().slice(0, 400) : r.principal_comment;
      if (newCt !== r.class_teacher_comment) tally("class_teacher", r.student_id, newCt);
      if (newPc !== r.principal_comment) tally("principal", r.student_id, newPc);
      if (newCt !== r.class_teacher_comment || newPc !== r.principal_comment) {
        await tx.execute(sql`
          update student_term_reports set class_teacher_comment = ${newCt}, principal_comment = ${newPc}
          where batch_id = ${b.id} and student_id = ${r.student_id}`);
        comments++;
      }
    }
    // AI drafts that are now saved comments are no longer needed.
    if (drafts.size) await tx.execute(sql`
      delete from ai_comment_drafts d using student_term_reports r
      where d.batch_id = ${b.id} and r.batch_id = d.batch_id and r.student_id = d.student_id
        and ((d.kind = 'class_teacher' and length(trim(r.class_teacher_comment)) > 0)
          or (d.kind = 'principal' and length(trim(r.principal_comment)) > 0))`);
    if (ctOk) {
      const traits = await rows<{ id: number }>(tx, sql`select id from behaviour_traits where status = 'active'`);
      const items = b.uses_skills ? await rows<{ id: number }>(tx, sql`
        select i.id from skill_items i join skill_domains d on d.id = i.domain_id where i.status = 'active' and d.status = 'active'`) : [];
      const oldT = new Map((await rows<{ k: string; rating: number }>(tx, sql`
        select student_id || ':' || trait_id as k, rating from trait_ratings where batch_id = ${b.id}`)).map((x) => [x.k, x.rating]));
      const oldS = new Map((await rows<{ k: string; rating: string }>(tx, sql`
        select student_id || ':' || item_id as k, rating from skill_ratings where batch_id = ${b.id}`)).map((x) => [x.k, x.rating]));
      for (const r of reports) {
        for (const t of traits) {
          const raw = form.get(`t_${r.student_id}_${t.id}`);
          if (raw === null) continue;
          const v = raw === "" ? null : Number(raw);
          if (v !== null && !(Number.isInteger(v) && v >= 1 && v <= 5)) return { error: "Behaviour ratings are from 1 to 5." };
          const old = oldT.get(`${r.student_id}:${t.id}`) ?? null;
          if (old === v) continue;
          if (v === null) await tx.execute(sql`delete from trait_ratings where batch_id = ${b.id} and student_id = ${r.student_id} and trait_id = ${t.id}`);
          else await tx.execute(sql`
            insert into trait_ratings(school_id, batch_id, student_id, trait_id, rating)
            values (${me.membership.schoolId}, ${b.id}, ${r.student_id}, ${t.id}, ${v})
            on conflict (batch_id, student_id, trait_id) do update set rating = excluded.rating`);
          ratings++;
        }
        for (const it of items) {
          const raw = form.get(`k_${r.student_id}_${it.id}`);
          if (raw === null) continue;
          const v = raw === "" ? null : String(raw);
          if (v !== null && !(SKILL_RATINGS as readonly string[]).includes(v)) return { error: "Choose a skill rating from the list." };
          const old = oldS.get(`${r.student_id}:${it.id}`) ?? null;
          if (old === v) continue;
          if (v === null) await tx.execute(sql`delete from skill_ratings where batch_id = ${b.id} and student_id = ${r.student_id} and item_id = ${it.id}`);
          else await tx.execute(sql`
            insert into skill_ratings(school_id, batch_id, student_id, item_id, rating)
            values (${me.membership.schoolId}, ${b.id}, ${r.student_id}, ${it.id}, ${v})
            on conflict (batch_id, student_id, item_id) do update set rating = excluded.rating`);
          ratings++;
        }
      }
    }
    if (!comments && !ratings) return { ok: "No changes to save." };
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "results.comments_saved", entityType: "class_results", entityId: b.id,
      summary: `Updated comments and ratings for ${b.label} (${b.term_name}, ${b.session}): ${comments} comment row(s), ${ratings} rating(s)` +
        (fromAi + aiEdited ? `; ${fromAi + aiEdited} from AI drafts (${aiEdited} edited by the teacher)` : ""), ip,
    });
    return { ok: `Saved: ${comments} student comment(s) and ${ratings} rating(s) updated.` };
  });
}

// ---------------------------------------------------------------------------
// Class workflow: submit, approve, return or reopen, publish
// ---------------------------------------------------------------------------
const STEPS = {
  submit: { fn: "submit_class_results", action: "results.submitted", done: "submitted to the principal for approval" },
  approve: { fn: "approve_class_results", action: "results.approved", done: "approved" },
  reopen: { fn: "reopen_class_results", action: "results.reopened", done: "sent back to the class teacher" },
  publish: { fn: "publish_class_results", action: "results.published", done: "published" },
} as const;

export async function classStep(_: FormState, form: FormData): Promise<FormState> {
  const me = await resultsUser();
  const p = z.object({ batch_id: zId(), step: z.enum(["submit", "approve", "reopen", "publish"]) })
    .safeParse({ batch_id: form.get("batch_id"), step: form.get("step") });
  if (!p.success) return { error: "Unknown step." };
  const reason = String(form.get("reason") ?? "").trim().slice(0, 300);
  if (p.data.step === "reopen" && reason.length < 5) return { fieldErrors: { reason: "Give a reason (at least 5 characters)." } };
  if ((p.data.step === "approve" || p.data.step === "publish" || p.data.step === "reopen") && !roleCan(me.membership.role, "results.approve"))
    return { error: "Only the principal or a school administrator can do this." };
  const step = STEPS[p.data.step];
  let done: string = p.data.step;
  let info = { arm: "", term: "" };
  const r = await run(me, async (tx, ip) => {
    const b = await batchById(tx, p.data.batch_id);
    if (!b) return { error: "Class results not found." };
    info = { arm: b.label, term: `${b.term_name}, ${b.session}` };
    const wasPublished = b.status === "published";
    if (p.data.step === "reopen") done = wasPublished ? "reopened" : "returned";
    if (p.data.step === "reopen") await tx.execute(sql`select app.reopen_class_results(${b.id}, ${reason})`);
    else await tx.execute(sql.raw(`select app.${step.fn}(${Number(b.id)})`));
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: p.data.step === "reopen" && wasPublished ? "results.reopened" : p.data.step === "reopen" ? "results.returned" : step.action,
      entityType: "class_results", entityId: b.id,
      summary: `${b.label} results (${b.term_name}, ${b.session}) ${p.data.step === "reopen" && wasPublished ? "reopened; report cards withdrawn until republished" : step.done}${reason ? `: ${reason}` : ""}`,
      changes: { status: { from: BATCH_STATUS[b.status]?.label ?? b.status, to: p.data.step } }, ip,
    });
    return { ok: `${b.label} results ${p.data.step === "reopen" && wasPublished ? "reopened" : step.done}.`, id: b.id };
  });
  if (r?.id) {
    const x = { id: String(r.id), ...info, note: reason };
    if (p.data.step === "submit") notify(me, "results_submitted", r.id, x);
    if (p.data.step === "publish") notify(me, "report_cards", r.id, x);
    if (p.data.step === "reopen") notify(me, "results_returned", r.id, x);
  }
  // The buttons change with the status, so confirm on the page itself.
  if (r?.id) redirect(`/results/class/${r.id}?done=${done}`);
  return r;
}

// ---------------------------------------------------------------------------
// Settings (administrators)
// ---------------------------------------------------------------------------
async function settingsUser() {
  return requireSchoolUser("academics.manage");
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function installResultDefaults(_: FormState, __: FormData): Promise<FormState> {
  const me = await settingsUser();
  return run(me, async (tx, ip) => {
    await tx.execute(sql`select app.install_result_defaults()`);
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "results.settings_installed", entityType: "school", entityId: me.membership.schoolId,
      summary: "Set up the starter result settings (CA 40 / exam 60, A–F and WAEC grading, traits, nursery skills)", ip,
    });
    return { ok: "Starter settings added. Adjust them below." };
  });
}

export async function saveScheme(_: FormState, form: FormData): Promise<FormState> {
  const me = await settingsUser();
  const schemeId = form.get("scheme_id") ? zId().safeParse(form.get("scheme_id")) : null;
  if (schemeId && !schemeId.success) return { error: "Scheme not found." };
  const name = String(form.get("name") ?? "").trim();
  if (name.length < 2 || name.length > 60) return { fieldErrors: { name: "Name the scheme (2 to 60 characters)." } };
  const comps: { name: string; short: string; max: number; exam: boolean }[] = [];
  for (let i = 0; i < 6; i++) {
    const n = String(form.get(`c_name_${i}`) ?? "").trim();
    const s = String(form.get(`c_short_${i}`) ?? "").trim();
    const m = String(form.get(`c_max_${i}`) ?? "").trim();
    if (!n && !s && !m) continue;
    if (n.length < 2 || !/^[A-Za-z0-9 ]{1,8}$/.test(s) || !/^\d{1,3}$/.test(m) || Number(m) < 1 || Number(m) > 100)
      return { error: `Row ${i + 1}: give a name, a short name (up to 8 letters or digits) and a maximum score from 1 to 100.` };
    comps.push({ name: n, short: s, max: Number(m), exam: form.get(`c_exam_${i}`) === "on" });
  }
  if (!comps.length) return { error: "Add at least one component." };
  const total = comps.reduce((a, c) => a + c.max, 0);
  if (total !== 100) return { error: `The maximum scores must add up to 100 (they add up to ${total}).` };
  return run(me, async (tx, ip) => {
    let id = schemeId?.data;
    if (id) {
      const ok = await one<{ id: number }>(tx, sql`update assessment_schemes set name = ${name} where id = ${id} returning id`);
      if (!ok) return { error: "Scheme not found." };
      await tx.execute(sql`delete from assessment_components where scheme_id = ${id}`);
    } else {
      id = (await one<{ id: number }>(tx, sql`
        insert into assessment_schemes(school_id, name) values (${me.membership.schoolId}, ${name}) returning id`))!.id;
    }
    for (const [i, c] of comps.entries())
      await tx.execute(sql`
        insert into assessment_components(school_id, scheme_id, name, short_name, max_score, is_exam, sort_order)
        values (${me.membership.schoolId}, ${id}, ${c.name}, ${c.short}, ${c.max}, ${c.exam}, ${i + 1})`);
    await tx.execute(sql`set constraints all immediate`);
    const desc = comps.map((c) => `${c.short} ${c.max}`).join(", ");
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: schemeId ? "results.scheme_changed" : "results.scheme_added", entityType: "assessment_scheme", entityId: id,
      summary: `${schemeId ? "Changed" : "Added"} assessment scheme ${name}: ${desc}. Terms already started keep their own copy.`, ip,
    });
    return { ok: `${name} saved (${desc}).` };
  });
}

export async function saveGradingScale(_: FormState, form: FormData): Promise<FormState> {
  const me = await settingsUser();
  const scaleId = form.get("scale_id") ? zId().safeParse(form.get("scale_id")) : null;
  if (scaleId && !scaleId.success) return { error: "Grading scale not found." };
  const name = String(form.get("name") ?? "").trim();
  if (name.length < 2 || name.length > 60) return { fieldErrors: { name: "Name the scale (2 to 60 characters)." } };
  const bands: { grade: string; min: number; remark: string }[] = [];
  for (let i = 0; i < 12; i++) {
    const g = String(form.get(`g_${i}`) ?? "").trim().toUpperCase();
    const m = String(form.get(`m_${i}`) ?? "").trim();
    const r = String(form.get(`r_${i}`) ?? "").trim().slice(0, 40);
    if (!g && !m) continue;
    if (!/^[A-Z][A-Z0-9+-]{0,3}$/.test(g) || !/^\d{1,3}(\.\d{1,2})?$/.test(m) || Number(m) > 100)
      return { error: `Row ${i + 1}: give a grade (such as A or B2) and the lowest score for it (0 to 100).` };
    bands.push({ grade: g, min: Number(m), remark: r });
  }
  if (bands.length < 2) return { error: "A grading scale needs at least two grades." };
  if (!bands.some((b) => b.min === 0)) return { error: "The lowest grade must start at 0 so every score gets a grade." };
  if (new Set(bands.map((b) => b.min)).size !== bands.length) return { error: "Two grades have the same lowest score." };
  if (new Set(bands.map((b) => b.grade)).size !== bands.length) return { error: "Each grade can appear only once." };
  return run(me, async (tx, ip) => {
    let id = scaleId?.data;
    if (id) {
      const ok = await one<{ id: number }>(tx, sql`update grading_scales set name = ${name} where id = ${id} returning id`);
      if (!ok) return { error: "Grading scale not found." };
      await tx.execute(sql`delete from grade_bands where scale_id = ${id}`);
    } else {
      id = (await one<{ id: number }>(tx, sql`
        insert into grading_scales(school_id, name) values (${me.membership.schoolId}, ${name}) returning id`))!.id;
    }
    for (const b of bands)
      await tx.execute(sql`
        insert into grade_bands(school_id, scale_id, grade, min_score, remark)
        values (${me.membership.schoolId}, ${id}, ${b.grade}, ${b.min}, ${b.remark})`);
    await tx.execute(sql`set constraints all immediate`);
    const desc = [...bands].sort((a, b) => b.min - a.min).map((b) => `${b.grade} ${b.min}+`).join(", ");
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: scaleId ? "results.grading_changed" : "results.grading_added", entityType: "grading_scale", entityId: id,
      summary: `${scaleId ? "Changed" : "Added"} grading scale ${name}: ${desc}. Terms already started keep their own copy.`, ip,
    });
    return { ok: `${name} saved.` };
  });
}

export async function deleteSetting(_: FormState, form: FormData): Promise<FormState> {
  const me = await settingsUser();
  const kind = form.get("kind");
  const id = zId().safeParse(form.get("id"));
  if (!id.success || (kind !== "scheme" && kind !== "scale")) return { error: "Not found." };
  return run(me, async (tx, ip) => {
    const r = kind === "scheme"
      ? await one<{ name: string }>(tx, sql`delete from assessment_schemes where id = ${id.data} returning name`)
      : await one<{ name: string }>(tx, sql`delete from grading_scales where id = ${id.data} returning name`);
    if (!r) return { error: "Not found." };
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: `results.${kind}_deleted`, entityType: kind === "scheme" ? "assessment_scheme" : "grading_scale",
      entityId: id.data, summary: `Deleted ${kind === "scheme" ? "assessment scheme" : "grading scale"} ${r.name}`, ip,
    });
    return { ok: `${r.name} deleted.` };
  }).then((r) => r?.error === "That record is in use or no longer exists, so this change is not possible."
    ? { error: "A level still uses it. Choose another for that level first." } : r);
}

export async function saveLevelSettings(_: FormState, form: FormData): Promise<FormState> {
  const me = await settingsUser();
  return run(me, async (tx, ip) => {
    const school = await one<{ levels: string[] }>(tx, sql`select levels from schools where id = ${me.membership.schoolId}`);
    const done: string[] = [];
    for (const level of LEVELS) {
      if (!school?.levels.includes(level)) continue;
      const scheme = zId().safeParse(form.get(`scheme_${level}`));
      const scale = zId().safeParse(form.get(`scale_${level}`));
      if (!scheme.success || !scale.success) return { error: `Choose a scheme and a grading scale for ${LEVEL_LABELS[level]}.` };
      const scores = form.get(`scores_${level}`) === "on";
      const skills = form.get(`skills_${level}`) === "on";
      const pos = form.get(`pos_${level}`) === "on";
      if (!scores && !skills) return { error: `${LEVEL_LABELS[level]}: report subject scores, skills, or both.` };
      await tx.execute(sql`
        insert into level_result_settings(school_id, level, scheme_id, grading_scale_id, uses_scores, uses_skills, show_positions)
        values (${me.membership.schoolId}, ${level}, ${scheme.data}, ${scale.data}, ${scores}, ${skills}, ${pos})
        on conflict (school_id, level) do update set scheme_id = excluded.scheme_id, grading_scale_id = excluded.grading_scale_id,
          uses_scores = excluded.uses_scores, uses_skills = excluded.uses_skills, show_positions = excluded.show_positions`);
      done.push(`${LEVEL_LABELS[level]}: ${scores ? "scores" : ""}${scores && skills ? " and " : ""}${skills ? "skills" : ""}${pos ? ", positions shown" : ""}`);
    }
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "results.levels_changed", entityType: "school", entityId: me.membership.schoolId,
      summary: `Result settings per level: ${done.join("; ")}. Terms already started keep their own copy.`, ip,
    });
    return { ok: "Level settings saved. They apply to terms whose results have not started yet." };
  });
}

export async function addTraitOrSkill(_: FormState, form: FormData): Promise<FormState> {
  const me = await settingsUser();
  const kind = String(form.get("kind") ?? "");
  const name = String(form.get("name") ?? "").trim();
  if (name.length < 2) return { fieldErrors: { name: "Enter a name." } };
  return run(me, async (tx, ip) => {
    let id: number | undefined;
    if (kind === "affective" || kind === "psychomotor") {
      id = (await one<{ id: number }>(tx, sql`
        insert into behaviour_traits(school_id, name, kind, sort_order)
        values (${me.membership.schoolId}, ${name}, ${kind}, (select coalesce(max(sort_order), 0) + 1 from behaviour_traits where kind = ${kind}))
        returning id`))?.id;
    } else if (kind === "domain") {
      id = (await one<{ id: number }>(tx, sql`
        insert into skill_domains(school_id, name, sort_order)
        values (${me.membership.schoolId}, ${name}, (select coalesce(max(sort_order), 0) + 1 from skill_domains)) returning id`))?.id;
    } else if (kind === "skill") {
      const d = zId().safeParse(form.get("domain_id"));
      if (!d.success) return { error: "Choose the area for this skill." };
      id = (await one<{ id: number }>(tx, sql`
        insert into skill_items(school_id, domain_id, name, sort_order)
        values (${me.membership.schoolId}, ${d.data}, ${name}, (select coalesce(max(sort_order), 0) + 1 from skill_items where domain_id = ${d.data}))
        returning id`))?.id;
    } else return { error: "Unknown item." };
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: "results.item_added", entityType: kind === "domain" || kind === "skill" ? "skill" : "behaviour_trait",
      entityId: id ?? null, summary: `Added ${kind === "domain" ? "skill area" : kind === "skill" ? "nursery skill" : `${kind} trait`} "${name}"`, ip,
    });
    return { ok: `"${name}" added.` };
  });
}

export async function toggleTraitOrSkill(_: FormState, form: FormData): Promise<FormState> {
  const me = await settingsUser();
  const kind = String(form.get("kind") ?? "");
  const id = zId().safeParse(form.get("id"));
  if (!id.success) return { error: "Not found." };
  const table = kind === "trait" ? "behaviour_traits" : kind === "domain" ? "skill_domains" : kind === "skill" ? "skill_items" : null;
  if (!table) return { error: "Not found." };
  return run(me, async (tx, ip) => {
    const r = await one<{ name: string; status: string }>(tx, sql`
      update ${sql.raw(table)} set status = case status when 'active' then 'archived' else 'active' end
      where id = ${id.data} returning name, status`);
    if (!r) return { error: "Not found." };
    await audit(tx, me, {
      schoolId: me.membership.schoolId, action: r.status === "active" ? "results.item_restored" : "results.item_archived", entityType: table,
      entityId: id.data, summary: `${r.status === "active" ? "Restored" : "Stopped using"} "${r.name}" on report cards`, ip,
    });
    return { ok: r.status === "active" ? `"${r.name}" is back on report cards.` : `"${r.name}" will no longer appear on new report cards.` };
  });
}
