"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { zId } from "@/lib/ids";
import { withContext, one } from "@/lib/db";
import { contextOf, requestIp, requirePlatformAdmin, requireSchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { batchById } from "@/lib/results";
import { AI_MODEL, aiClient, aiConfigured, aiErrorDetail, aiErrorMessage } from "@/lib/ai/client";
import { draftComments, studentsNeedingComments, type CommentKind, type DraftContext } from "@/lib/ai/comments";
import type { FormState } from "./auth";

/** AI drafts per class and comment kind per day, so a mistake cannot run up the school's bill. */
const DAILY_RUNS = 6;

/** Drafts the missing class teacher's or principal's comments for a class's results. Nothing is saved as a comment. */
export async function draftReportComments(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "scores.enter")) redirect("/dashboard");
  const id = zId().safeParse(form.get("batch_id"));
  const kind = form.get("kind") === "principal" ? "principal" : "class_teacher" as CommentKind;
  if (!id.success) return { error: "Class results not found." };
  if (!(await hasFeature(me, "results")) || !(await hasFeature(me, "ai_assist")))
    return { error: "Your school's plan does not include the AI assistant." };
  if (!aiConfigured()) return { error: "The AI assistant is not connected yet. Please ask Termly support." };
  const isAdmin = me.membership.role === "school_admin";

  // 1. Read what the AI needs, as the signed-in person (Row-Level Security applies).
  let ctx: DraftContext, students: Awaited<ReturnType<typeof studentsNeedingComments>>;
  try {
    const got = await withContext(contextOf(me), async (tx) => {
      const b = await batchById(tx, id.data);
      if (!b) return { error: "Class results not found." } as const;
      const ok = kind === "class_teacher"
        ? (isAdmin || b.is_class_teacher) && b.status === "in_progress"
        : isAdmin && (b.status === "in_progress" || b.status === "submitted");
      if (!ok) return { error: "These comments are locked, or you may not write them." } as const;
      const runs = await one<{ n: number }>(tx, sql`
        select count(*)::int as n from ai_requests
        where purpose = 'report_comments' and subject_id = ${b.id} and created_at > now() - interval '1 day'`);
      if ((runs?.n ?? 0) >= DAILY_RUNS) return { error: `AI drafts were already made ${DAILY_RUNS} times today for this class. Please try again tomorrow.` } as const;
      const term = await one<{ starts_on: string; ends_on: string }>(tx, sql`
        select starts_on::text, ends_on::text from terms where id = ${b.term_id}`);
      const c: DraftContext = {
        batchId: b.id, termId: b.term_id, armId: b.class_arm_id, classLabel: b.label, level: b.level,
        termName: `${b.term_name}, ${b.session}`, showPositions: b.show_positions,
        termStarts: term!.starts_on, termEnds: term!.ends_on,
      };
      return { ctx: c, students: await studentsNeedingComments(tx, c, kind) } as const;
    });
    if ("error" in got) return { error: got.error };
    ctx = got.ctx; students = got.students;
  } catch (e) {
    return dbRefusal(e, "Could not read the class results.");
  }
  if (!students.length) return { ok: kind === "class_teacher" ? "Every student already has a class teacher's comment." : "Every student already has a principal's comment." };
  if (kind === "class_teacher" && students.every((s) => !s.subjects.length && s.average === null))
    return { error: "There are no subject results yet. Accept the subject score sheets first, then draft comments." };

  // 2. Ask the AI (outside any database transaction).
  let result: Awaited<ReturnType<typeof draftComments>> | null = null;
  let failure: unknown = null;
  try {
    result = await draftComments(ctx, kind, students);
  } catch (e) {
    failure = e;
  }

  // 3. Record the use, and keep the drafts for the teacher to review.
  const ip = await requestIp();
  try {
    const saved = await withContext(contextOf(me), async (tx) => {
      const req = await one<{ id: number }>(tx, sql`
        insert into ai_requests(school_id, user_id, user_name, purpose, subject_id, model, status, items, input_tokens, output_tokens, error)
        values (${me.membership.schoolId}, ${me.userId}, ${me.fullName}, 'report_comments', ${ctx.batchId}, ${result?.model ?? AI_MODEL},
                ${result ? "ok" : "failed"}, ${result?.drafts.size ?? 0}, ${result?.inputTokens ?? 0}, ${result?.outputTokens ?? 0},
                ${failure ? aiErrorDetail(failure) : ""})
        returning id`);
      if (!result) return 0;
      let n = 0;
      for (const s of students) {
        const body = result.drafts.get(s.student_id);
        if (!body) continue;
        await tx.execute(sql`delete from ai_comment_drafts where batch_id = ${ctx.batchId} and student_id = ${s.student_id} and kind = ${kind}`);
        await tx.execute(sql`
          insert into ai_comment_drafts(school_id, batch_id, student_id, kind, body, request_id, created_by)
          values (${me.membership.schoolId}, ${ctx.batchId}, ${s.student_id}, ${kind}, ${body}, ${req!.id}, ${me.userId})`);
        n++;
      }
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "ai.comments_drafted", entityType: "class_results", entityId: ctx.batchId,
        summary: `AI drafted ${n} ${kind === "class_teacher" ? "class teacher's" : "principal's"} comment(s) for ${ctx.classLabel} (${ctx.termName}) for review`, ip,
      });
      return n;
    });
    revalidatePath(`/results/class/${ctx.batchId}/comments`);
    if (failure) return { error: aiErrorMessage(failure) };
    const missed = students.length - saved;
    return { ok: `Drafted ${saved} comment(s)${missed ? ` (${missed} could not be drafted; write those yourself)` : ""}. They are not saved yet: read and edit each one, then press Save.` };
  } catch (e) {
    return dbRefusal(e, "Could not keep the drafts.");
  }
}

/** Throws away this class's AI drafts of one kind. */
export async function discardReportDrafts(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "scores.enter")) redirect("/dashboard");
  const id = zId().safeParse(form.get("batch_id"));
  const kind = form.get("kind") === "principal" ? "principal" : "class_teacher";
  if (!id.success) return { error: "Class results not found." };
  try {
    const n = await withContext(contextOf(me), async (tx) => {
      const r = await tx.execute(sql`delete from ai_comment_drafts where batch_id = ${id.data} and kind = ${kind}`);
      return r.rowCount ?? 0;
    });
    revalidatePath(`/results/class/${id.data}/comments`);
    return { ok: n ? `Discarded ${n} AI draft(s).` : "There were no AI drafts to discard." };
  } catch (e) {
    return dbRefusal(e, "Could not discard the drafts.");
  }
}

/** Platform: checks that the AI provider key works, with a tiny request. No school data is sent. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function testAiConnection(_: FormState, __: FormData): Promise<FormState> {
  await requirePlatformAdmin();
  if (!aiConfigured()) return { error: "Not connected: ANTHROPIC_API_KEY is not set in Vercel's environment variables." };
  try {
    const started = Date.now();
    const res = await aiClient().messages.create({
      model: AI_MODEL,
      max_tokens: 2000,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: "Reply with the single word: ready" }],
    });
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    return { ok: `Connected. ${res.model} answered "${text.slice(0, 40)}" in ${((Date.now() - started) / 1000).toFixed(1)} s.` };
  } catch (e) {
    return { error: `${aiErrorMessage(e)} (${aiErrorDetail(e)})` };
  }
}
