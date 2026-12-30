import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { contextOf, requireSchoolUser } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { nairaWhole } from "@/lib/money";
import { resolveFilters } from "@/lib/reports/engine";
import { reportBySlug } from "@/lib/reports/defs";
import { owingStudents, reachableParents, reminderText } from "@/lib/fee-reminders";
import { sendFeeReminder } from "@/app/actions/fee-reminders";
import { ActionForm } from "@/components/action-form";
import { Field, Notice, PageHeader, Stat, StatRow } from "@/components/ui";
import { BackLink } from "../ui";

export const metadata: Metadata = { title: "Remind parents who owe" };

export default async function FeeRemindersPage({ searchParams }: PageProps<"/fees/reminders">) {
  const me = await requireSchoolUser("announcements.publish");
  if (!roleCan(me.membership.role, "finance.view")) redirect("/dashboard?denied=1");
  await requireFeature(me, "finance");
  await requireFeature(me, "messaging");
  const def = reportBySlug("outstanding")!;
  const sp = await searchParams;

  const data = await withContext(contextOf(me), async (tx) => {
    const { filters: f, options } = await resolveFilters(tx, def, sp);
    const owing = await owingStudents(tx, f.term?.id ?? null, f.arm?.label ?? null);
    const reach = await reachableParents(tx, owing.map((o) => Number(o.id)));
    const total = owing.reduce((n, o) => n + Number(o.owing), 0);
    return { f, options, owing, reach, total };
  });
  const { f, options: o, owing, reach, total } = data;
  const termValue = f.term ? String(f.term.id) : "all";
  const period = f.term ? `${f.term.name}, ${f.term.session}` : null;
  const text = reminderText(me.membership.schoolName, period, me.fullName);
  const unreachable = owing.length - reach.pupils;
  const debtors = `/reports/outstanding?term=${termValue}${f.arm ? `&arm=${f.arm.id}` : ""}`;

  return (
    <>
      <BackLink href={debtors}>Outstanding fees (debtors)</BackLink>
      <PageHeader title="Remind parents who owe"
        intro="Sends a polite fee reminder only to the parents of current pupils who still owe. Each parent sees their own child's balance in Termly; other parents' details are never shown." />

      <form method="get" className="mb-6 grid gap-3 sm:grid-cols-3 sm:items-end" aria-label="Who to remind">
        <div>
          <label htmlFor="f-term" className="label">Term</label>
          <select id="f-term" name="term" defaultValue={termValue} className="input">
            <option value="all">All terms</option>
            {o.terms.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.session}{t.status === "active" ? " (current)" : ""}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="f-arm" className="label">Class</label>
          <select id="f-arm" name="arm" defaultValue={f.arm?.id ?? ""} className="input">
            <option value="">All classes</option>
            {o.arms.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </div>
        <div><button className="btn btn-ghost">Update</button></div>
      </form>

      <StatRow>
        <Stat value={owing.length} label="Pupils who owe" />
        <Stat value={<span className="text-xl">{nairaWhole(total)}</span>} label="Owed in total" />
        <Stat value={reach.parents} label="Parents who will get it" note={`for ${reach.pupils} pupil${reach.pupils === 1 ? "" : "s"}`} />
      </StatRow>

      {owing.length === 0 ? (
        <Notice tone="ok">No current pupil owes for this choice. There is no one to remind.</Notice>
      ) : (
        <>
          {unreachable > 0 && reach.parents > 0 ? (
            <Notice tone="warn">
              {unreachable} pupil{unreachable === 1 ? " has" : "s have"} no parent signed in to Termly, so {unreachable === 1 ? "that family" : "those families"} will not get this reminder.
              Call them instead: the <Link className="underline" href={debtors}>debtors list</Link> shows each parent&apos;s phone number.
            </Notice>
          ) : null}
          {reach.parents === 0 ? (
            <Notice tone="warn">
              None of these families has a parent sign-in yet, so a reminder in Termly would reach no one. Call them using the{" "}
              <Link className="underline" href={debtors}>debtors list</Link>, and use <b>Give portal sign-in</b> on each pupil&apos;s page so parents get reminders next time.
            </Notice>
          ) : <>
          <Notice>
            Parents get it in their announcements, and as a phone notification if they turned notifications on. It is not sent by SMS or WhatsApp.
            After sending, you can see who has read it.
          </Notice>
          <div className="max-w-3xl">
            <ActionForm action={sendFeeReminder} submit={`Send to ${reach.parents} parent${reach.parents === 1 ? "" : "s"}`} pendingLabel="Sending…"
              className="grid gap-5" resetOnSuccess={false}
              confirm={`Send this fee reminder to ${reach.parents} parent${reach.parents === 1 ? "" : "s"}? It cannot be edited after sending.`}>
              <input type="hidden" name="term" value={termValue} />
              {f.arm ? <input type="hidden" name="arm" value={f.arm.id} /> : null}
              <Field label="Title" name="title" required defaultValue={text.title} />
              <div>
                <label htmlFor="f-body" className="label">Message</label>
                <textarea id="f-body" name="body" required rows={12} defaultValue={text.body} className="input min-h-0 py-2" maxLength={5000} />
                <p className="mt-1 text-xs text-muted">Keep amounts out of the message: each parent sees their own child&apos;s balance when they open Termly.</p>
              </div>
            </ActionForm>
          </div>
          </>}
        </>
      )}
    </>
  );
}
