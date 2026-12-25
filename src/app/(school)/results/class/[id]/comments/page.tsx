import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { hasFeature, requireFeature } from "@/lib/guards";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { studentName } from "@/lib/school";
import { batchById, fmtScore, ordinal, resultStudents, SKILL_LABELS, SKILL_RATINGS, TRAIT_SCALE } from "@/lib/results";
import { ActionForm } from "@/components/action-form";
import { Empty, Notice, PageHeader } from "@/components/ui";
import { saveClassReports } from "@/app/actions/results";
import { discardReportDrafts, draftReportComments } from "@/app/actions/ai";
import { aiConfigured } from "@/lib/ai/client";
import { BackLink, BatchChip } from "../../../tabs";

export const metadata: Metadata = { title: "Comments and ratings" };
// Drafting comments with AI can take up to a minute or two for a large class.
export const maxDuration = 120;

export default async function CommentsPage({ params }: PageProps<"/results/class/[id]/comments">) {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "scores.enter")) redirect("/dashboard");
  await requireFeature(me, "results");
  const id = parseId((await params).id);
  if (!id) notFound();
  const isAdmin = me.membership.role === "school_admin";
  const aiOn = await hasFeature(me, "ai_assist");

  const data = await withContext(contextOf(me), async (tx) => {
    const b = await batchById(tx, id);
    if (!b || !(isAdmin || b.is_class_teacher)) return null;
    const students = await resultStudents(tx, b.term_id, b.class_arm_id);
    const reports = await rows<{ student_id: number; class_teacher_comment: string; principal_comment: string; average: string | null; position: number | null }>(tx, sql`
      select student_id, class_teacher_comment, principal_comment, average, position from student_term_reports where batch_id = ${b.id}`);
    const traits = await rows<{ id: number; name: string; kind: string }>(tx, sql`
      select id, name, kind from behaviour_traits where status = 'active' order by kind, sort_order, name`);
    const items = b.uses_skills ? await rows<{ id: number; name: string; domain: string }>(tx, sql`
      select i.id, i.name, d.name as domain from skill_items i join skill_domains d on d.id = i.domain_id
      where i.status = 'active' and d.status = 'active' order by d.sort_order, d.name, i.sort_order, i.name`) : [];
    const tr = await rows<{ k: string; rating: number }>(tx, sql`
      select student_id || ':' || trait_id as k, rating from trait_ratings where batch_id = ${b.id}`);
    const sk = await rows<{ k: string; rating: string }>(tx, sql`
      select student_id || ':' || item_id as k, rating from skill_ratings where batch_id = ${b.id}`);
    const dr = await rows<{ k: string; body: string }>(tx, sql`
      select kind || ':' || student_id as k, body from ai_comment_drafts where batch_id = ${b.id}`);
    return { b, students, reports, traits, items, tr: new Map(tr.map((x) => [x.k, x.rating])), sk: new Map(sk.map((x) => [x.k, x.rating])),
      drafts: new Map(dr.map((x) => [x.k, x.body])) };
  });
  if (!data) notFound();
  const { b, students, reports, traits, items, tr, sk, drafts } = data;
  const ctOk = b.status === "in_progress";
  const pcOk = isAdmin && (b.status === "in_progress" || b.status === "submitted");
  const editable = ctOk || pcOk;
  const domains = [...new Set(items.map((i) => i.domain))];

  const body = students.map((s, n) => {
    const r = reports.find((x) => x.student_id === s.id);
    return (
      <fieldset key={s.id} className="border-b border-rule pb-5">
        <legend className="mb-2 w-full pt-4">
          <span className="text-muted tabular-nums">{n + 1}.</span> <b>{studentName(s)}</b> <span className="text-sm text-muted">{s.admission_no}</span>
          {b.uses_scores && r?.average ? <span className="ml-2 text-sm text-muted">Average {fmtScore(r.average, 2)}{b.show_positions && r.position ? `, ${ordinal(r.position)}` : ""}</span> : null}
        </legend>
        <div className="grid gap-3 lg:grid-cols-2">
          <div>
            <label htmlFor={`ct_${s.id}`} className="label">Class teacher&apos;s comment</label>
            {ctOk ? <CommentBox id={`ct_${s.id}`} saved={r?.class_teacher_comment ?? ""} draft={drafts.get(`class_teacher:${s.id}`)} />
              : <p className="text-sm">{r?.class_teacher_comment || <span className="text-muted">—</span>}</p>}
          </div>
          <div>
            <label htmlFor={`pc_${s.id}`} className="label">Principal&apos;s comment</label>
            {pcOk ? <CommentBox id={`pc_${s.id}`} saved={r?.principal_comment ?? ""} draft={drafts.get(`principal:${s.id}`)} />
              : <p className="text-sm">{r?.principal_comment || <span className="text-muted">{isAdmin ? "—" : "Written by the principal"}</span>}</p>}
          </div>
        </div>
        {traits.length ? (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {traits.map((t) => {
              const v = tr.get(`${s.id}:${t.id}`);
              return (
                <label key={t.id} className="text-sm">
                  <span className="block text-xs text-muted">{t.name}</span>
                  {ctOk ? (
                    <select name={`t_${s.id}_${t.id}`} defaultValue={v ?? ""} className="input min-h-9 py-1 text-sm">
                      <option value="">—</option>
                      {[5, 4, 3, 2, 1].map((x) => <option key={x} value={x}>{x} {TRAIT_SCALE[x]}</option>)}
                    </select>
                  ) : <b>{v ? `${v} ${TRAIT_SCALE[v]}` : "—"}</b>}
                </label>
              );
            })}
          </div>
        ) : null}
        {items.length ? domains.map((d) => (
          <div key={d} className="mt-3">
            <p className="text-xs font-semibold text-muted">{d}</p>
            <div className="mt-1 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {items.filter((i) => i.domain === d).map((i) => {
                const v = sk.get(`${s.id}:${i.id}`);
                return (
                  <label key={i.id} className="text-sm">
                    <span className="block text-xs">{i.name}</span>
                    {ctOk ? (
                      <select name={`k_${s.id}_${i.id}`} defaultValue={v ?? ""} className="input min-h-9 py-1 text-sm">
                        <option value="">—</option>
                        {SKILL_RATINGS.map((x) => <option key={x} value={x}>{SKILL_LABELS[x]}</option>)}
                      </select>
                    ) : <b>{v ? SKILL_LABELS[v as keyof typeof SKILL_LABELS] : "—"}</b>}
                  </label>
                );
              })}
            </div>
          </div>
        )) : null}
      </fieldset>
    );
  });

  return (
    <>
      <BackLink href={`/results/class/${b.id}`}>{b.label} results</BackLink>
      <PageHeader title={`Comments and ratings · ${b.label}`} intro={<>{b.term_name}, {b.session} · <BatchChip status={b.status} /></>} />
      {aiOn && students.length && (ctOk || pcOk) ? (
        <AiPanel batchId={b.id} connected={aiConfigured()} kinds={[...(ctOk ? ["class_teacher" as const] : []), ...(pcOk ? ["principal" as const] : [])]}
          draftCounts={{ class_teacher: [...drafts.keys()].filter((k) => k.startsWith("class_teacher:")).length, principal: [...drafts.keys()].filter((k) => k.startsWith("principal:")).length }} />
      ) : null}
      {!ctOk ? <Notice>{pcOk ? "The class teacher's comments and ratings are locked. You can still edit the principal's comments until you approve." : "These results are locked."}</Notice> : null}
      {students.length === 0 ? <Empty>No students in this class for the term.</Empty> : editable ? (
        <ActionForm action={saveClassReports} submit="Save comments and ratings" resetOnSuccess={false} className="grid gap-1">
          <input type="hidden" name="batch_id" value={b.id} />
          {body}
        </ActionForm>
      ) : <div className="grid gap-1">{body}</div>}
    </>
  );
}

/** A comment box. An AI draft fills an empty comment, marked, until the teacher saves it. */
function CommentBox({ id, saved, draft }: { id: string; saved: string; draft?: string }) {
  const showDraft = !saved.trim() && !!draft;
  return (
    <>
      <textarea key={showDraft ? `${id}-draft-${hash(draft!)}` : id} id={id} name={id} defaultValue={showDraft ? draft : saved} maxLength={400} rows={2}
        className={`input min-h-0 py-2 ${showDraft ? "border-amber bg-amber-bg/40" : ""}`} aria-describedby={showDraft ? `${id}-ai` : undefined} />
      {showDraft ? <p id={`${id}-ai`} className="mt-1 text-xs text-amber">AI draft, not saved yet. Check it is true for this student, edit it, then Save.</p> : null}
    </>
  );
}

function hash(t: string) {
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
  return h;
}

const KIND_LABEL = { class_teacher: "class teacher's comments", principal: "principal's comments" } as const;

function AiPanel({ batchId, connected, kinds, draftCounts }: {
  batchId: number; connected: boolean; kinds: ("class_teacher" | "principal")[]; draftCounts: Record<"class_teacher" | "principal", number>;
}) {
  return (
    <section className="my-4 rounded-lg border border-rule p-4">
      <h2 className="font-serif text-lg font-bold">AI assistant</h2>
      {!connected ? (
        <p className="mt-1 text-sm text-muted">Your school has the AI assistant, but it is not connected yet. Please ask Termly support.</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">
            Drafts comments for students who do not have one yet, from their subject results, average, position and attendance.
            Only first names and results are sent to the AI service. Drafts are not saved until you check them and press Save.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            {kinds.map((k) => (
              <div key={k} className="flex flex-wrap items-start gap-2">
                <ActionForm action={draftReportComments} submit={`Draft ${KIND_LABEL[k]} with AI`} inline buttonClass="btn btn-sm" resetOnSuccess={false}
                  pendingLabel="Drafting… (up to a minute)">
                  <input type="hidden" name="batch_id" value={batchId} />
                  <input type="hidden" name="kind" value={k} />
                </ActionForm>
                {draftCounts[k] ? (
                  <ActionForm action={discardReportDrafts} submit={`Discard ${draftCounts[k]} draft(s)`} inline buttonClass="btn btn-ghost btn-sm"
                    confirm="Discard these AI drafts? Comments you have already saved are not affected.">
                    <input type="hidden" name="batch_id" value={batchId} />
                    <input type="hidden" name="kind" value={k} />
                  </ActionForm>
                ) : null}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
