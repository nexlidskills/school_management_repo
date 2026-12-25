import "server-only";
import { z } from "zod/v4";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { sql } from "drizzle-orm";
import { rows, type Tx } from "@/lib/db";
import { attendancePercent, studentSummaries } from "@/lib/attendance";
import { AI_MODEL, AiOutputError, aiClient } from "./client";

export type CommentKind = "class_teacher" | "principal";

/** What the AI is told about one student. First name only: no surname, admission number or date of birth. */
export type StudentFacts = {
  ref: string;
  student_id: number;
  first_name: string;
  gender: string | null;
  average: number | null;
  position: number | null;
  class_size: number;
  subjects: { subject: string; total: number; grade: string }[];
  attendance_percent: number | null;
  previous_average: number | null;
  class_teacher_comment: string;
};

export type DraftContext = {
  batchId: number;
  termId: number;
  armId: number;
  classLabel: string;
  level: string;
  termName: string;
  showPositions: boolean;
  termStarts: string;
  termEnds: string;
};

/** Students of the class results who still need this comment, with their facts. Runs under the signed-in user's RLS. */
export async function studentsNeedingComments(tx: Tx, ctx: DraftContext, kind: CommentKind): Promise<StudentFacts[]> {
  const reports = await rows<{
    student_id: number; first_name: string; gender: string | null; average: string | null; position: number | null;
    class_teacher_comment: string; principal_comment: string; previous_average: string | null;
  }>(tx, sql`
    select r.student_id, s.first_name, s.gender, r.average, r.position, r.class_teacher_comment, r.principal_comment,
           (select p.average from student_term_reports p join class_result_batches pb on pb.id = p.batch_id
              join terms pt on pt.id = pb.term_id
             where p.student_id = r.student_id and pb.status = 'published' and pt.starts_on < ${ctx.termStarts}::date
             order by pt.starts_on desc limit 1) as previous_average
    from student_term_reports r join students s on s.id = r.student_id
    where r.batch_id = ${ctx.batchId}
    order by s.last_name, s.first_name`);
  const subjects = await rows<{ student_id: number; subject: string; total: string; grade: string }>(tx, sql`
    select x.student_id, sj.name as subject, x.total, x.grade
    from subject_results x join score_sheets sh on sh.id = x.sheet_id join subjects sj on sj.id = sh.subject_id
    where sh.batch_id = ${ctx.batchId}
    order by sj.name`);
  const today = new Date().toISOString().slice(0, 10);
  const to = ctx.termEnds < today ? ctx.termEnds : today;
  const att = ctx.termStarts <= to ? await studentSummaries(tx, ctx.termStarts, to, ctx.armId) : [];
  const attBy = new Map(att.map((a) => [a.student_id, attendancePercent(a)]));
  const need = reports.filter((r) => !(kind === "class_teacher" ? r.class_teacher_comment : r.principal_comment).trim());
  return need.map((r, i) => ({
    ref: `S${i + 1}`,
    student_id: r.student_id,
    first_name: r.first_name,
    gender: r.gender,
    average: r.average === null ? null : Number(r.average),
    position: ctx.showPositions ? r.position : null,
    class_size: reports.length,
    subjects: subjects.filter((x) => x.student_id === r.student_id).map((x) => ({ subject: x.subject, total: Number(x.total), grade: x.grade })),
    attendance_percent: attBy.get(r.student_id) ?? null,
    previous_average: r.previous_average === null ? null : Number(r.previous_average),
    class_teacher_comment: kind === "principal" ? r.class_teacher_comment : "",
  }));
}

const SYSTEM = `You write report-card comments for a Nigerian school. Teachers read every draft and edit it before it is saved, so write something a careful, caring teacher would sign.

Rules:
- Base every statement only on the facts given for that student. Do not invent subjects, scores, behaviour, events or family details.
- Use the student's first name, or he/she/they as their gender allows. Never use a surname.
- Mention something specific: the strongest subject or an improvement, and one subject or habit to work on when the facts show one.
- Be honest about weak results but always encouraging and respectful. Never mock, label or compare the student with named classmates.
- Use simple British English that parents across Nigeria will understand. No slang, no emojis, no exclamation marks in a row.
- Vary the wording between students; do not start every comment the same way.
- Class teacher's comment: one or two sentences, at most 280 characters.
- Principal's comment: one short sentence, at most 160 characters, in the principal's voice, which may build on the class teacher's comment.
- Return exactly one comment for every student ref given, and nothing else.`;

const Output = z.object({
  comments: z.array(z.object({ ref: z.string(), comment: z.string() })),
});

export type DraftResult = { drafts: Map<number, string>; inputTokens: number; outputTokens: number; model: string };

function describe(ctx: DraftContext, kind: CommentKind, students: StudentFacts[]) {
  const who = kind === "class_teacher" ? "the class teacher's comment" : "the principal's comment";
  const lines = students.map((s) => ({
    ref: s.ref, first_name: s.first_name, gender: s.gender ?? "not recorded",
    average: s.average, position: s.position, class_size: s.position ? s.class_size : undefined,
    previous_term_average: s.previous_average, attendance_percent: s.attendance_percent,
    subjects: s.subjects, class_teacher_comment: s.class_teacher_comment || undefined,
  }));
  return `Write ${who} for each student below.
Class: ${ctx.classLabel} (${ctx.level.replace("_", " ")}), ${ctx.termName}.
Scores are out of 100. "position" is the student's place in a class of "class_size" (missing when the school does not show positions). Missing values were not recorded: do not mention them.

${JSON.stringify(lines, null, 1)}`;
}

/** Asks Claude for draft comments, a group of students at a time. Returns drafts keyed by student id. */
export async function draftComments(ctx: DraftContext, kind: CommentKind, students: StudentFacts[]): Promise<DraftResult> {
  const client = aiClient();
  const groups: StudentFacts[][] = [];
  for (let i = 0; i < students.length; i += 15) groups.push(students.slice(i, i + 15));
  const limit = 400;
  const results = await Promise.all(groups.map(async (group) => {
    for (let attempt = 1; ; attempt++) {
      const res = await client.beta.messages.parse({
        model: AI_MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium", format: betaZodOutputFormat(Output) },
        system: SYSTEM,
        messages: [{ role: "user", content: describe(ctx, kind, group) }],
      });
      const usage = { input: res.usage.input_tokens ?? 0, output: res.usage.output_tokens ?? 0 };
      if (res.stop_reason === "schema_enforcement_failed" && attempt < 2) continue;
      if (res.stop_reason === "refusal") throw new AiOutputError("The AI service declined to write these comments.");
      if (res.stop_reason !== "end_turn" || !res.parsed_output) throw new AiOutputError("The AI service did not finish the drafts. Please try again.");
      const byRef = new Map(group.map((s) => [s.ref, s.student_id]));
      const drafts = new Map<number, string>();
      for (const c of res.parsed_output.comments) {
        const id = byRef.get(c.ref);
        const text = c.comment.replace(/\s+/g, " ").trim();
        if (id && text) drafts.set(id, text.length > limit ? text.slice(0, limit - 1).replace(/\s+\S*$/, "") + "…" : text);
      }
      return { drafts, usage, model: res.model };
    }
  }));
  const drafts = new Map<number, string>();
  let inputTokens = 0, outputTokens = 0;
  for (const r of results) {
    r.drafts.forEach((v, k) => drafts.set(k, v));
    inputTokens += r.usage.input;
    outputTokens += r.usage.output;
  }
  return { drafts, inputTokens, outputTokens, model: results[0]?.model ?? AI_MODEL };
}
