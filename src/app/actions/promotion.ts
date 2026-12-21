"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { parseId } from "@/lib/ids";
import { withContext, one, type Tx } from "@/lib/db";
import { contextOf, requestIp, requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal, zodErrors } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { naira } from "@/lib/money";
import { LEVEL_NAMES } from "@/lib/promotion";
import type { FormState } from "./auth";

/** Runs `fn` in the signed-in school's context, words database refusals, and refreshes the affected pages. */
async function run(me: SchoolUser, fn: (tx: Tx, ip: string | null) => Promise<FormState>, duplicate?: string): Promise<FormState> {
  if (!(await hasFeature(me, "academics"))) return { error: "Your school's plan does not include this feature." };
  const ip = await requestIp();
  try {
    const r = await withContext(contextOf(me), (tx) => fn(tx, ip));
    revalidatePath("/promotion", "layout");
    revalidatePath("/dashboard");
    return r;
  } catch (e) {
    return dbRefusal(e, duplicate);
  }
}

const log = (tx: Tx, me: SchoolUser, ip: string | null, action: string, entityType: string, entityId: number | null,
  summary: string, changes?: Record<string, unknown>) =>
  audit(tx, me, { schoolId: me.membership.schoolId, action, entityType, entityId, summary, changes: changes ?? null, ip });

const admin = () => requireSchoolUser("promotion.manage");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function sessionName(tx: Tx, id: number) {
  return (await one<{ name: string }>(tx, sql`select name from academic_sessions where id = ${id}`))?.name ?? "";
}

// ============================================================================
// The promotion list
// ============================================================================
export async function preparePromotions(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const sessionId = parseId(form.get("session_id"));
  if (!sessionId) return { error: "Choose a session." };
  return run(me, async (tx, ip) => {
    const r = await one<{ n: number }>(tx, sql`select app.prepare_promotions(${sessionId}) as n`);
    const name = await sessionName(tx, sessionId);
    await log(tx, me, ip, "promotion.prepared", "academic_session", sessionId,
      `Prepared the ${name} promotion list (${plural(r!.n, "student")}) from the published results`);
    return { ok: `Promotion list prepared for ${plural(r!.n, "student")}. Suggestions use the results published so far; decisions already made are kept.` };
  });
}

export async function acceptSuggestions(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const sessionId = parseId(form.get("session_id"));
  const armId = parseId(form.get("arm_id"));
  if (!sessionId) return { error: "Choose a session." };
  let n = 0;
  const r = await run(me, async (tx, ip) => {
    n = (await one<{ n: number }>(tx, sql`select app.accept_promotion_suggestions(${sessionId}, ${armId}) as n`))!.n;
    const name = await sessionName(tx, sessionId);
    const arm = armId ? (await one<{ l: string }>(tx, sql`select app.arm_label(${armId}) as l`))?.l : null;
    if (n) {
      await log(tx, me, ip, "promotion.suggestions_accepted", "academic_session", sessionId,
        `Accepted the suggested outcome for ${plural(n, "student")}${arm ? ` in ${arm}` : ""}, ${name}`);
    }
    return { ok: "accepted" };
  });
  if (r?.ok !== "accepted") return r;
  // The button goes once nothing is left to accept, so the result is shown on the page.
  redirect(`/promotion?session=${sessionId}&done=accepted&n=${n}`);
}

const decideSchema = z.object({
  // "promote:12", "repeat:9" (decision and class arm) or "graduate".
  outcome: z.string().regex(/^(promote|repeat):\d+$|^graduate$/, "Choose what happens to the student next session"),
  note: z.string().trim().max(300, "Keep the note under 300 characters"),
});

export async function decidePromotion(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Promotion record not found." };
  const p = decideSchema.safeParse({ outcome: form.get("outcome") ?? "", note: form.get("note") ?? "" });
  if (!p.success) return zodErrors(p.error.issues);
  const [decision, arm] = p.data.outcome.split(":");
  const armId = arm ? Number(arm) : null;
  let next: { id: number } | null | undefined = null;
  let sessionId = 0;
  const r = await run(me, async (tx, ip) => {
    const before = await one<{ decision: string | null; to_label: string; student: string; from_label: string; session: string; session_id: number; suggested: string | null }>(tx, sql`
      select d.decision, d.to_label, s.first_name || ' ' || s.last_name as student, d.from_label, se.name as session, d.session_id, d.suggested
      from promotion_decisions d join students s on s.id = d.student_id join academic_sessions se on se.id = d.session_id where d.id = ${id}`);
    if (!before) return { error: "Promotion record not found." };
    await tx.execute(sql`select app.decide_promotion(${id}, ${decision}, ${armId}, ${p.data.note})`);
    const after = await one<{ to_label: string }>(tx, sql`select to_label from promotion_decisions where id = ${id}`);
    const outcome = decision === "graduate" ? "graduate" : decision === "promote" ? `move up to ${after!.to_label}` : `repeat in ${after!.to_label}`;
    await log(tx, me, ip, "promotion.decided", "promotion_decision", id,
      `${before.student} (${before.from_label}, ${before.session}): ${outcome}${decision !== before.suggested ? ` (suggested: ${before.suggested ?? "none"})` : ""}`,
      { decision: { from: before.decision, to: decision }, to_label: { from: before.to_label, to: after!.to_label }, note: p.data.note || undefined });
    sessionId = before.session_id;
    // The next student still waiting, in class order.
    next = await one<{ id: number }>(tx, sql`
      select d.id from promotion_decisions d join class_arms a on a.id = d.from_class_arm_id join classes c on c.id = a.class_id
      join students s on s.id = d.student_id
      where d.session_id = ${before.session_id} and d.decision is null
      order by c.sort_order, a.name, s.last_name, s.first_name limit 1`);
    return { ok: "saved" };
  });
  if (r?.ok !== "saved") return r;
  const n = next as { id: number } | null | undefined;
  redirect(n ? `/promotion/${n.id}?saved=${id}` : `/promotion?session=${sessionId}&saved=${id}`);
}

export async function clearDecision(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Promotion record not found." };
  const r = await run(me, async (tx, ip) => {
    const d = await one<{ student: string; decision: string | null }>(tx, sql`
      select s.first_name || ' ' || s.last_name as student, d.decision from promotion_decisions d join students s on s.id = d.student_id where d.id = ${id}`);
    if (!d) return { error: "Promotion record not found." };
    await tx.execute(sql`select app.clear_promotion_decision(${id})`);
    await log(tx, me, ip, "promotion.cleared", "promotion_decision", id, `Cleared the promotion decision for ${d.student} (was ${d.decision ?? "none"})`);
    return { ok: "cleared" };
  });
  if (r?.ok !== "cleared") return r;
  redirect(`/promotion/${id}?done=cleared`);
}

// ============================================================================
// Moving to the new session
// ============================================================================
export async function rolloverSession(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const from = parseId(form.get("from_session_id"));
  const to = parseId(form.get("to_session_id"));
  if (!from || !to) return { error: "Create the next session (with its three terms) first." };
  const copyTeachers = form.get("copy_teachers") === "on";
  const r = await run(me, async (tx, ip) => {
    const x = await one<{ id: number }>(tx, sql`select app.rollover_session(${from}, ${to}, ${copyTeachers}) as id`);
    const roll = await one<{ from_name: string; to_name: string; promoted: number; repeated: number; graduated: number;
      subjects_copied: number; teachers_copied: number; owing_kobo: number; owing_students: number }>(tx, sql`
      select f.name as from_name, t.name as to_name, r.promoted, r.repeated, r.graduated, r.subjects_copied, r.teachers_copied,
             r.owing_kobo, r.owing_students
      from session_rollovers r join academic_sessions f on f.id = r.from_session_id join academic_sessions t on t.id = r.to_session_id
      where r.id = ${x!.id}`);
    await log(tx, me, ip, "session.rolled_over", "session_rollover", x!.id,
      `Moved from ${roll!.from_name} to ${roll!.to_name}: ${roll!.promoted} promoted, ${roll!.repeated} repeating, ${roll!.graduated} graduated; `
      + `${plural(roll!.subjects_copied, "class subject")} and ${plural(roll!.teachers_copied, "teacher assignment")} copied; `
      + `${naira(roll!.owing_kobo)} unpaid on ${plural(roll!.owing_students, "student")}'s bills stays on their accounts. `
      + `The first term of ${roll!.to_name} is now current`,
      { copy_teachers: copyTeachers });
    return { ok: "moved" };
  }, "This session has already moved to the next session.");
  if (r?.ok !== "moved") return r;
  redirect(`/promotion?session=${from}&done=moved`);
}

// ============================================================================
// Rules
// ============================================================================
const ruleSchema = z.object({
  level: z.enum(["nursery", "primary", "junior_secondary", "senior_secondary"]),
  method: z.enum(["results", "automatic"], { message: "Choose how students are promoted" }),
  min_average: z.coerce.number({ message: "Enter the pass average" }).min(0, "Between 0 and 100").max(100, "Between 0 and 100"),
  pass_mark: z.coerce.number({ message: "Enter the subject pass mark" }).min(0, "Between 0 and 100").max(100, "Between 0 and 100"),
});

export async function saveRule(_: FormState, form: FormData): Promise<FormState> {
  const me = await admin();
  const p = ruleSchema.safeParse({
    level: form.get("level"), method: form.get("method"), min_average: form.get("min_average"), pass_mark: form.get("pass_mark"),
  });
  if (!p.success) return zodErrors(p.error.issues);
  const subjects = [...new Set(form.getAll("subject_ids").map((v) => parseId(v)).filter((v): v is number => !!v))];
  const d = p.data;
  return run(me, async (tx, ip) => {
    const rule = await one<{ id: number; method: string; min_average: string; pass_mark: string; subjects: string }>(tx, sql`
      select r.id, r.method, r.min_average, r.pass_mark,
             coalesce((select string_agg(sj.name, ', ' order by sj.name) from promotion_rule_subjects ps join subjects sj on sj.id = ps.subject_id
                        where ps.rule_id = r.id), '') as subjects
      from promotion_rules r where r.level = ${d.level}`);
    if (!rule) return { error: "Promotion rules are set up the first time a promotion list is prepared." };
    await tx.execute(sql`update promotion_rules set method = ${d.method}, min_average = ${d.min_average}, pass_mark = ${d.pass_mark},
      updated_by = ${me.userId}, updated_at = now() where id = ${rule.id}`);
    await tx.execute(sql`delete from promotion_rule_subjects where rule_id = ${rule.id}`);
    if (d.method === "results" && subjects.length) {
      await tx.execute(sql`
        insert into promotion_rule_subjects(school_id, rule_id, subject_id)
        select ${me.membership.schoolId}, ${rule.id}, s.id from subjects s
        where s.status = 'active' and s.id::text = any (string_to_array(${subjects.join(",")}, ','))`);
    }
    const after = await one<{ subjects: string }>(tx, sql`
      select coalesce(string_agg(sj.name, ', ' order by sj.name), '') as subjects
      from promotion_rule_subjects ps join subjects sj on sj.id = ps.subject_id where ps.rule_id = ${rule.id}`);
    const desc = d.method === "automatic" ? "automatic promotion"
      : `average ${d.min_average}${after!.subjects ? `, pass (${d.pass_mark}) in ${after!.subjects}` : ""}`;
    await log(tx, me, ip, "promotion.rule_changed", "promotion_rule", rule.id, `Promotion rule for ${LEVEL_NAMES[d.level]}: ${desc}`, {
      method: { from: rule.method, to: d.method }, min_average: { from: Number(rule.min_average), to: d.min_average },
      pass_mark: { from: Number(rule.pass_mark), to: d.pass_mark }, subjects: { from: rule.subjects, to: after!.subjects },
    });
    return { ok: `${LEVEL_NAMES[d.level]} rule saved. Prepare the promotion list again to update its suggestions.` };
  });
}
