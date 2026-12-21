import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { classArms, decisionById, promotionSessions } from "@/lib/promotion";
import { ActionForm } from "@/components/action-form";
import { Notice, PageHeader, Section, formatDateTime } from "@/components/ui";
import { clearDecision, decidePromotion } from "@/app/actions/promotion";
import { BackLink } from "../../fees/ui";
import { OutcomeChip, SavedNotice, promotionUser } from "../ui";

export const metadata: Metadata = { title: "Promotion decision" };

export default async function DecisionPage({ params, searchParams }: PageProps<"/promotion/[id]">) {
  const me = await promotionUser();
  const id = parseId((await params).id);
  if (!id) notFound();
  const sp = await searchParams;
  const savedId = parseId(sp.saved);
  const data = await withContext(contextOf(me), async (tx) => {
    const d = await decisionById(tx, id);
    if (!d) return null;
    const session = (await promotionSessions(tx)).find((s) => s.id === d.session_id)!;
    const arms = await classArms(tx, [d.class_id, ...(d.next_class_id ? [d.next_class_id] : [])]);
    const saved = savedId ? await decisionById(tx, savedId) : null;
    return { d, session, arms, saved };
  });
  if (!data) notFound();
  const { d, session, arms, saved } = data;
  const open = me.manage && !d.rollover_id && session.t3_status !== "planned";

  // Every allowed outcome, with the class arm: "Promote to JSS 2 A", "Repeat in JSS 1 B", "Graduate".
  const options: { value: string; label: string; kind: string }[] = [
    ...arms.filter((a) => a.class_id === d.next_class_id).map((a) => ({ value: `promote:${a.id}`, label: `Promote to ${a.label}`, kind: "promote" })),
    ...arms.filter((a) => a.class_id === d.class_id).map((a) => ({ value: `repeat:${a.id}`, label: `Repeat in ${a.label}`, kind: "repeat" })),
    ...(d.is_terminal ? [{ value: "graduate", label: "Graduate (leaves the school)", kind: "graduate" }] : []),
  ];
  const current = d.decision === "graduate" ? "graduate" : d.decision ? `${d.decision}:${d.to_class_arm_id}` : null;
  // Preselect the decision, else the suggestion with its usual arm.
  const suggestedValue = d.suggested === "graduate" ? "graduate" : d.suggested && d.suggested_arm ? `${d.suggested}:${d.suggested_arm}` : null;
  const preset = current ?? suggestedValue;

  return (
    <>
      <BackLink href={`/promotion?session=${d.session_id}`}>Promotion list, {session.name}</BackLink>
      <PageHeader title={d.student} intro={`${d.admission_no} · ${d.from_label}, ${session.name}`}
        actions={<Link href={`/students/${d.student_id}`} className="btn btn-ghost">Student record</Link>} />

      <SavedNotice d={saved} next />
      {sp.done === "cleared" ? <Notice tone="ok">The decision was cleared. The student needs a decision again before the school moves on.</Notice> : null}
      {d.rollover_id ? <Notice tone="ok">This decision was applied when the school moved to the next session. It is a permanent record.</Notice> : null}

      <div className="grid gap-8 lg:grid-cols-2">
        <Section title="What the results say">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Session average</dt><dd className="font-semibold tabular-nums">{d.average ?? "—"}{d.terms_counted ? ` (from ${d.terms_counted} published term${d.terms_counted === 1 ? "" : "s"})` : ""}</dd>
            <dt className="text-muted">Required subjects</dt><dd>{d.terms_counted && d.subject_notes ? d.subject_notes : "—"}</dd>
            <dt className="text-muted">Suggestion</dt><dd><OutcomeChip value={d.suggested} /><span className="mt-1 block">{d.suggestion_reason}</span></dd>
          </dl>
          <p className="mt-3 text-sm text-muted">Averages are the mean of the session&apos;s published term averages. <Link href="/promotion/rules" className="underline">Promotion rules</Link></p>
        </Section>

        <Section title="Decision">
          {d.decision ? (
            <div className="mb-4 text-sm">
              <OutcomeChip value={d.decision} />{" "}
              {d.decision === "graduate" ? "Graduates and leaves the school." : d.decision === "promote" ? `Moves up to ${d.to_label}.` : `Repeats in ${d.to_label}.`}
              {d.note ? <span className="mt-1 block">“{d.note}”</span> : null}
              <span className="mt-1 block text-muted">Decided by {d.decided_by_name}, {formatDateTime(d.decided_at)}</span>
            </div>
          ) : <p className="mb-4 text-sm text-muted">Not decided yet.</p>}

          {open ? (
            <>
              <ActionForm key={d.decided_at ?? "undecided"} action={decidePromotion} submit="Save decision" className="grid gap-4" resetOnSuccess={false}>
                <input type="hidden" name="id" value={d.id} />
                <fieldset>
                  <legend className="label">Next session</legend>
                  <div className="grid gap-2">
                    {options.map((o) => (
                      <label key={o.value} className="flex items-center gap-2 text-sm">
                        <input type="radio" name="outcome" value={o.value} defaultChecked={o.value === preset} required />
                        <span>{o.label}{o.kind === d.suggested ? <span className="ml-1 text-muted">(suggested)</span> : null}</span>
                      </label>
                    ))}
                  </div>
                  {!options.length ? <p className="text-sm text-red">{d.class_name} has no active arms to move to. Check the class in Classes and subjects.</p> : null}
                </fieldset>
                <div>
                  <label htmlFor="f-note" className="label">Note{d.suggested ? " (needed if you differ from the suggestion)" : " (needed: there is no suggestion)"}</label>
                  <textarea id="f-note" name="note" rows={2} maxLength={300} defaultValue={d.note} className="input"
                    placeholder="e.g. Promoted on trial: holiday lessons agreed with the parents" />
                </div>
              </ActionForm>
              {d.decision ? (
                <div className="mt-4">
                  <ActionForm action={clearDecision} submit="Clear the decision" inline buttonClass="btn btn-ghost btn-sm">
                    <input type="hidden" name="id" value={d.id} />
                  </ActionForm>
                </div>
              ) : null}
            </>
          ) : !d.rollover_id && me.manage ? (
            <p className="text-sm text-muted">Decisions open in the third term.</p>
          ) : null}
        </Section>
      </div>
    </>
  );
}
