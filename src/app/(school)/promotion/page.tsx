import type { Metadata } from "next";
import Link from "next/link";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import {
  currentPromotionSession, decisionById, followingSession, promotionSessions, rolloverFrom, sessionDecisions, sessionOwing, unlisted,
  type DecisionRow,
} from "@/lib/promotion";
import { naira } from "@/lib/money";
import { ActionForm } from "@/components/action-form";
import { Check, Empty, Notice, PageHeader, Section, Stat, StatRow, formatDate, formatDateTime } from "@/components/ui";
import { acceptSuggestions, preparePromotions, rolloverSession } from "@/app/actions/promotion";
import { OutcomeChip, PromotionTabs, SavedNotice, promotionUser } from "./ui";

export const metadata: Metadata = { title: "Promotion" };

export default async function PromotionPage({ searchParams }: PageProps<"/promotion">) {
  const me = await promotionUser();
  const sp = await searchParams;
  const data = await withContext(contextOf(me), async (tx) => {
    const sessions = await promotionSessions(tx);
    const asked = parseId(sp.session);
    const session = (asked && sessions.find((s) => s.id === asked)) || currentPromotionSession(sessions);
    if (!session) return { sessions, session: null };
    return {
      sessions, session,
      decisions: await sessionDecisions(tx, session.id),
      rollover: me.manage ? await rolloverFrom(tx, session.id) : null,
      next: await followingSession(tx, session.name),
      unlisted: me.manage ? (await unlisted(tx, session.id))!.n : 0,
      owing: me.manage ? await sessionOwing(tx, session.id) : null,
      saved: parseId(sp.saved) ? await decisionById(tx, parseId(sp.saved)!) : null,
    };
  });
  const { sessions, session } = data;
  if (!session) {
    return (<><PageHeader title="Promotion" /><Empty>Set up a session and its terms in Classes and subjects first.</Empty></>);
  }
  const decisions = data.decisions!;
  const moved = !!session.rollover_id;
  const open = !moved && session.t3_status !== "planned";
  const decided = decisions.filter((d) => d.decision);
  const waiting = decisions.length - decided.length;
  const count = (k: string) => decided.filter((d) => d.decision === k).length;
  const shown = sessions.filter((s) => s.decisions > 0 || s.id === session.id || s.status === "active");

  // Group by class arm, in class order.
  const groups: { arm: number; label: string; rows: DecisionRow[] }[] = [];
  for (const d of decisions) {
    const g = groups.at(-1);
    if (g && g.arm === d.from_class_arm_id) g.rows.push(d);
    else groups.push({ arm: d.from_class_arm_id, label: d.from_label, rows: [d] });
  }

  return (
    <>
      <PageHeader title="Promotion"
        intro={me.manage
          ? "At the end of a session, Termly suggests who is promoted, who repeats and who graduates, from the published results and the promotion rules. You decide each student, then move the school to the new session in one step."
          : "The promotion list for the classes you are class teacher of. The principal makes the decisions."} />
      {me.manage ? <PromotionTabs current="/promotion" /> : null}

      {shown.length > 1 ? (
        <nav className="mb-6 flex flex-wrap gap-2 text-sm" aria-label="Sessions">
          {shown.map((s) => (
            <Link key={s.id} href={`/promotion?session=${s.id}`}
              className={`rounded-full border px-3 py-1 ${s.id === session.id ? "border-teal bg-teal text-white" : "border-rule"}`}
              aria-current={s.id === session.id ? "page" : undefined}>
              {s.name}{s.status === "active" ? " (current)" : s.rollover_id ? " (moved on)" : ""}
            </Link>
          ))}
        </nav>
      ) : null}

      <SavedNotice d={data.saved ?? null} />
      {data.saved && !decisions.some((x) => !x.decision) && !moved ? <Notice tone="ok">Every student on the list has a decision. You can move to the new session below.</Notice> : null}
      {sp.done === "accepted" ? (
        <Notice tone="ok">{Number(sp.n) ? `Accepted the suggestion for ${sp.n} student${Number(sp.n) === 1 ? "" : "s"}.` : "Nothing to accept: every student with a suggestion already has a decision."} Students without a suggestion still need your decision.</Notice>
      ) : null}
      {sp.done === "moved" ? <Notice tone="ok">Done. Students have moved to the new session and its first term is now current. Check class teachers and subjects in Classes and subjects, then issue the new term&apos;s bills.</Notice> : null}

      {moved && data.rollover ? (
        <Section title={`Moved to ${data.rollover.to_name}`}>
          <p className="mb-3 text-sm">
            On {formatDateTime(data.rollover.run_at)}, {data.rollover.run_by_name} moved the school from {data.rollover.from_name} to {data.rollover.to_name}:{" "}
            <b>{data.rollover.promoted}</b> promoted, <b>{data.rollover.repeated}</b> repeating, <b>{data.rollover.graduated}</b> graduated.{" "}
            {data.rollover.subjects_copied ? `${data.rollover.subjects_copied} class subjects were copied to the new session` : "The new session already had its class subjects"}
            {data.rollover.teachers_copied ? `, and ${data.rollover.teachers_copied} teacher assignments were copied` : ", and no teacher assignments were copied"}.{" "}
            {Number(data.rollover.owing_kobo) > 0
              ? <>{naira(data.rollover.owing_kobo)} was still unpaid on the bills of {data.rollover.owing_students} student{data.rollover.owing_students === 1 ? "" : "s"}; it stays on their accounts and shows as arrears on new bills.</>
              : <>Every bill of the session was paid.</>}
          </p>
          <p className="text-sm text-muted">These decisions are a permanent record and cannot be changed.</p>
        </Section>
      ) : null}

      {!moved && session.t3_status === "planned" ? (
        <Notice>
          The {session.name} promotion list opens in the third term (from {formatDate(session.t3_starts)}), when the session&apos;s results are in.
          {me.manage ? <> Until then you can set the <Link href="/promotion/rules" className="underline">promotion rules</Link>{shown.length > 1 ? ", or look at an earlier session above" : ""}.</> : null}
        </Notice>
      ) : null}

      {open && me.manage ? (
        <>
          <StatRow>
            <Stat value={decisions.length} label="Students on the list" />
            <Stat value={decided.length} label="Decided" />
            <Stat value={waiting} label="Waiting for a decision" />
            <Stat value={decisions.filter((d) => d.suggested === "repeat").length} label="Suggested to repeat" />
          </StatRow>
          {data.unlisted ? (
            <Notice tone="warn">{data.unlisted} student{data.unlisted === 1 ? " is" : "s are"} in a class but not on the list yet{decisions.length ? " (admitted or moved since it was prepared)" : ""}. Prepare the list{decisions.length ? " again" : ""} to add them.</Notice>
          ) : null}
          <div className="mb-8 flex flex-wrap items-start gap-3">
            <ActionForm action={preparePromotions} submit={decisions.length ? "Prepare the list again" : "Prepare the promotion list"} inline
              buttonClass={decisions.length ? "btn btn-ghost" : "btn"}>
              <input type="hidden" name="session_id" value={session.id} />
            </ActionForm>
            {decisions.some((d) => !d.decision && d.suggested) ? (
              <ActionForm action={acceptSuggestions} submit="Accept every suggestion" inline buttonClass="btn btn-ghost"
                confirm="Accept the suggested outcome for every student who has one and no decision yet? You can still change each one before moving to the new session.">
                <input type="hidden" name="session_id" value={session.id} />
              </ActionForm>
            ) : null}
          </div>
        </>
      ) : null}

      {groups.length ? groups.map((g) => {
        const pending = g.rows.filter((d) => !d.decision && d.suggested).length;
        return (
          <Section key={g.arm} title={`${g.label} (${g.rows.length})`}
            aside={open && me.manage && pending ? (
              <ActionForm action={acceptSuggestions} submit={`Accept ${pending} suggestion${pending === 1 ? "" : "s"}`} inline buttonClass="btn btn-ghost btn-sm">
                <input type="hidden" name="session_id" value={session.id} /><input type="hidden" name="arm_id" value={g.arm} />
              </ActionForm>
            ) : undefined}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr><th>Student</th><th className="text-right">Average</th><th className="hidden lg:table-cell">Required subjects</th>
                    <th>Suggested</th><th>Decision</th></tr>
                </thead>
                <tbody>
                  {g.rows.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <Link href={`/promotion/${d.id}`} className="font-semibold underline">{d.student}</Link>
                        <span className="block text-xs text-muted">{d.admission_no}</span>
                      </td>
                      <td className="text-right tabular-nums">{d.average ?? "—"}
                        <span className="block text-xs text-muted">{d.terms_counted ? `${d.terms_counted} term${d.terms_counted === 1 ? "" : "s"}` : ""}</span></td>
                      <td className="hidden text-sm lg:table-cell">{d.terms_counted && d.subject_notes ? d.subject_notes : <span className="text-muted">—</span>}</td>
                      <td><OutcomeChip value={d.suggested} /><span className="mt-1 block max-w-xs text-xs text-muted">{d.suggestion_reason}</span></td>
                      <td>
                        {d.decision ? (
                          <>
                            <OutcomeChip value={d.decision} />
                            <span className="mt-1 block text-xs">{d.decision === "graduate" ? "Leaves the school" : d.decision === "promote" ? `To ${d.to_label}` : `Stays in ${d.to_label}`}</span>
                            {d.note ? <span className="block max-w-xs text-xs text-muted">{d.note}</span> : null}
                          </>
                        ) : open && me.manage ? <Link href={`/promotion/${d.id}`} className="btn btn-sm">Decide</Link> : <span className="text-muted">Not decided</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        );
      }) : (open || moved ? (
        <Empty>{me.manage ? "The promotion list has not been prepared yet." : "There is nothing to show for your classes in this session yet."}</Empty>
      ) : null)}

      {open && me.manage ? (
        <Section title={data.next ? `Move to ${data.next.name}` : "Move to the next session"}>
          {!data.next ? (
            <p className="text-sm">Create the next session, with its three terms, in <Link href="/academics" className="underline">Classes and subjects</Link> first.</p>
          ) : (
            <>
              <ul className="mb-4 list-disc pl-5 text-sm">
                <li>{count("promote")} promoted and {count("repeat")} repeating students get a class in {data.next.name}, starting {formatDate(data.next.starts_on)}; {count("graduate")} graduate and leave the school.</li>
                <li>Every {session.name} class place is closed. Report cards, attendance and bills stay with the {session.name} classes.</li>
                <li>Class subjects are copied to {data.next.name} where it has none yet; teacher assignments too, if you tick the box.</li>
                <li>{data.owing && Number(data.owing.owing) > 0
                  ? `${naira(data.owing.owing)} is still unpaid on the bills of ${data.owing.students} student${data.owing.students === 1 ? "" : "s"}. It stays on their families' accounts and shows as arrears on new bills.`
                  : `Nothing is unpaid on ${session.name} bills.`}</li>
                <li>The first term of {data.next.name} becomes the current term and {session.name} closes. This cannot be undone.</li>
              </ul>
              {waiting ? (
                <Notice tone="warn">{waiting} student{waiting === 1 ? " still needs" : "s still need"} a decision before the school can move to {data.next.name}.</Notice>
              ) : decisions.length && !data.unlisted ? (
                <ActionForm action={rolloverSession} submit={`Move to ${data.next.name}`} className="grid gap-3"
                  confirm={`Move every student to ${data.next.name} now? ${count("promote")} promoted, ${count("repeat")} repeating, ${count("graduate")} graduating. This closes ${session.name} and cannot be undone.`}>
                  <input type="hidden" name="from_session_id" value={session.id} />
                  <input type="hidden" name="to_session_id" value={data.next.id} />
                  <Check label="Keep the same class teachers and subject teachers in the new session (you can change them afterwards)" name="copy_teachers" defaultChecked />
                </ActionForm>
              ) : null}
            </>
          )}
        </Section>
      ) : null}
    </>
  );
}
