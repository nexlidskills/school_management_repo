import Link from "next/link";
import type { Metadata } from "next";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { sessionsWithTerms } from "@/lib/academics-data";
import { ActionForm } from "@/components/action-form";
import { Check, Chip, Empty, Field, Notice, PageHeader, Section, formatDate } from "@/components/ui";
import { closeTerm, createSession, setCurrentTerm, updateTermDates } from "@/app/actions/academics";
import { AcademicsTabs } from "./tabs";

export const metadata: Metadata = { title: "Sessions and terms" };

const STATUS_LABEL: Record<string, string> = { planned: "Planned", active: "Current", closed: "Closed" };
const STATUS_CHIP: Record<string, string> = { planned: "trial", active: "active", closed: "off" };

export default async function SessionsPage() {
  const me = await requireSchoolUser("academics.manage");
  await requireFeature(me, "academics");
  const sessions = await withContext(contextOf(me), (tx) => sessionsWithTerms(tx));
  const current = sessions.flatMap((s) => s.terms.map((t) => ({ ...t, session: s.name }))).find((t) => t.status === "active");
  const latest = sessions[0];
  const nextName = latest ? latest.name.split("/").map((y) => Number(y) + 1).join("/") : `${new Date().getFullYear()}/${new Date().getFullYear() + 1}`;

  return (
    <>
      <PageHeader title="Classes and subjects" intro="The school's calendar, classes, subjects and who teaches them." />
      <AcademicsTabs current="/academics" />
      {current ? (
        <Notice tone="ok">Current term: <b>{current.name}, {current.session}</b> ({formatDate(current.starts_on)} to {formatDate(current.ends_on)}).</Notice>
      ) : (
        <Notice tone="warn">No term is current. Choose “Make current” on a term so admissions, attendance and results know which term they belong to.</Notice>
      )}

      {sessions.map((s) => (
        <Section key={s.id} title={`Session ${s.name}`}
          aside={<span className="text-sm text-muted">{formatDate(s.starts_on)} to {formatDate(s.ends_on)} · <Chip value={STATUS_CHIP[s.status]} label={STATUS_LABEL[s.status]} /></span>}>
          <div className="tbl-wrap max-w-full overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Term</th><th>Dates</th><th>Status</th><th /></tr></thead>
              <tbody>
                {s.terms.map((t) => (
                  <tr key={t.id}>
                    <td className="align-top"><b>{t.name}</b></td>
                    <td>
                      <ActionForm action={updateTermDates} submit="Save dates" buttonClass="btn btn-ghost btn-sm" resetOnSuccess={false}
                        className="grid items-end gap-2 sm:grid-cols-[repeat(3,minmax(130px,1fr))_auto]">
                        <input type="hidden" name="term_id" value={t.id} />
                        <Field label="Starts" name="starts_on" type="date" defaultValue={t.starts_on} required />
                        <Field label="Ends" name="ends_on" type="date" defaultValue={t.ends_on} required />
                        <Field label="Next term begins" name="next_term_begins_on" type="date" defaultValue={t.next_term_begins_on} />
                      </ActionForm>
                    </td>
                    <td className="align-top"><Chip value={STATUS_CHIP[t.status]} label={STATUS_LABEL[t.status]} /></td>
                    <td className="whitespace-nowrap text-right align-top">
                      {t.status !== "active" ? (
                        <ActionForm action={setCurrentTerm} submit="Make current" buttonClass="btn btn-sm" inline
                          confirm={`Make the ${t.name.toLowerCase()} of ${s.name} the current term?${current ? ` The ${current.name.toLowerCase()} of ${current.session} will be closed.` : ""}`}>
                          <input type="hidden" name="term_id" value={t.id} />
                        </ActionForm>
                      ) : (
                        <ActionForm action={closeTerm} submit="Close term" buttonClass="btn btn-danger btn-sm" inline
                          confirm={`Close the ${t.name.toLowerCase()} of ${s.name}? No term will be current until you make another one current.`}>
                          <input type="hidden" name="term_id" value={t.id} />
                        </ActionForm>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ))}
      {sessions.length === 0 ? <Empty>No sessions yet. Create the first one below.</Empty> : null}

      <Section title="Add a session">
        <p className="mb-3 text-sm text-muted">Every session has exactly three terms. Enter the dates of each; you can change them later.
          To start the new session, create it here, then use <Link href="/promotion" className="underline">Promotion</Link> in the third term:
          it moves every student up (or keeps them back, or graduates them) and makes the new session&apos;s first term current.</p>
        <ActionForm action={createSession} submit="Create session" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Session" name="name" defaultValue={nextName} required placeholder="2027/2028" />
          <div className="hidden lg:col-span-3 lg:block" />
          <Field label="First term starts" name="t1_start" type="date" required />
          <Field label="First term ends" name="t1_end" type="date" required />
          <Field label="Second term starts" name="t2_start" type="date" required />
          <Field label="Second term ends" name="t2_end" type="date" required />
          <Field label="Third term starts" name="t3_start" type="date" required />
          <Field label="Third term ends" name="t3_end" type="date" required />
          <Field label="Next session begins" name="next_start" type="date" />
          <Check label="Copy each class's subjects from the latest session" name="copy_subjects" defaultChecked={!!latest} />
        </ActionForm>
      </Section>
    </>
  );
}
