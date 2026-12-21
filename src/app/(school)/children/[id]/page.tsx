import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { contextOf } from "@/lib/auth/session";
import { rows, withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { studentName } from "@/lib/school";
import { activeTerm, attendancePercent, flagPercent, studentSummaries } from "@/lib/attendance";
import { studentReportCards } from "@/lib/results";
import { accountInvoices } from "@/lib/finance";
import { inbox } from "@/lib/messaging";
import { naira } from "@/lib/money";
import { Empty, PageHeader, Section, Stat, StatRow, formatDate, formatDateTime } from "@/components/ui";
import { MarkChip, Percent } from "../../attendance/tabs";
import { InvoiceChip, Money, BackLink } from "../../fees/ui";
import { myChildren, parentUser } from "../ui";

export const metadata: Metadata = { title: "My child" };

export default async function ChildPage({ params }: PageProps<"/children/[id]">) {
  const { me, features } = await parentUser();
  const id = parseId((await params).id);
  if (!id) notFound();
  const has = (f: Parameters<typeof features.has>[0]) => features.has(f);

  const data = await withContext(contextOf(me), async (tx) => {
    // Row-Level Security: another family's child is simply not found.
    const [child] = await myChildren(tx, id);
    if (!child) return null;
    const term = has("attendance") ? await activeTerm(tx) : undefined;
    const att = term ? (await studentSummaries(tx, term.starts_on, term.ends_on)).find((s) => s.student_id === id) : undefined;
    const flag = term ? await flagPercent(tx) : 75;
    const marks = term ? await rows<{ taken_on: string; status: string; note: string }>(tx, sql`
      select g.taken_on, r.status, r.note from attendance_records r join attendance_registers g on g.id = r.register_id
      where r.student_id = ${id} and g.term_id = ${term.id} and r.status <> 'present'
      order by g.taken_on desc limit 12`) : [];
    const cards = has("results") ? (await studentReportCards(tx, id)).filter((c) => !c.withdrawn) : [];
    const bills = has("finance") ? (await accountInvoices(tx, id)).filter((b) => Number(b.student_id) === id) : [];
    const notices = has("messaging") ? (await inbox(tx, { limit: 5 })) : [];
    return { child, term, att, flag, marks, cards, bills, notices };
  });
  if (!data) notFound();
  const { child, term, att, flag, marks, cards, bills, notices } = data;
  const live = bills.filter((b) => b.status === "issued");
  const owed = live.reduce((n, b) => n + Number(b.total_kobo) - Number(b.paid_kobo), 0);

  return (
    <>
      <BackLink href="/children">My children</BackLink>
      <PageHeader title={studentName(child)}
        intro={`${child.arm ?? "Not in a class"} · Admission number ${child.admission_no}${child.status !== "active" ? ` · ${child.status}` : ""}`} />

      <StatRow>
        {term && att ? <Stat value={<Percent value={attendancePercent(att)} flag={flag} />} label={`Attendance, ${term.name}`} /> : null}
        {has("results") ? <Stat value={cards.length} label={cards.length === 1 ? "Report card" : "Report cards"} /> : null}
        {has("finance") ? <Stat value={owed > 0 ? naira(owed) : "Paid"} label={owed > 0 ? "Fees to pay" : "School fees"} /> : null}
      </StatRow>

      {term ? (
        <Section title={`Attendance: ${term.name}, ${term.session}`}>
          {att ? (
            <p className="mb-3 text-sm">{att.days} school days recorded: {att.present} present, {att.absent} absent, {att.late} late{att.excused ? `, ${att.excused} excused` : ""}.</p>
          ) : <Empty>No attendance has been recorded this term yet.</Empty>}
          {marks.length ? (
            <>
              <h3 className="mb-1 text-sm font-semibold">Days not marked present</h3>
              <ul className="divide-y divide-rule text-sm">
                {marks.map((m) => (
                  <li key={m.taken_on} className="flex flex-wrap items-center gap-x-3 py-1.5">
                    <span className="w-28 tabular-nums">{formatDate(m.taken_on)}</span><MarkChip mark={m.status} />
                    {m.note ? <span className="text-muted">{m.note}</span> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </Section>
      ) : null}

      {features.has("results") ? (
        <Section title="Report cards">
          {cards.length ? (
            <ul className="divide-y divide-rule">
              {cards.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <span><b>{c.term_name}, {c.session}</b> <span className="text-sm text-muted">· {c.label} · published {formatDate(c.published_at)}</span></span>
                  <span className="flex gap-2">
                    <Link href={`/results/report/${c.id}`} className="btn btn-ghost btn-sm">View</Link>
                    <a href={`/results/report/${c.id}/pdf`} className="btn btn-ghost btn-sm">PDF</a>
                  </span>
                </li>
              ))}
            </ul>
          ) : <Empty>No report card has been published yet. Report cards appear here once the school approves and publishes the term&apos;s results.</Empty>}
        </Section>
      ) : null}

      {features.has("finance") ? (
        <Section title="School fees" aside={<Link href={`/fees/accounts/${child.id}`} className="text-sm font-semibold text-teal underline">Full statement</Link>}>
          {live.length ? (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Bill</th><th className="hidden text-right sm:table-cell">Total</th><th className="hidden text-right sm:table-cell">Paid</th><th className="text-right">To pay</th><th /></tr></thead>
                <tbody>
                  {live.map((b) => (
                    <tr key={b.id}>
                      <td><Link href={`/fees/invoices/${b.id}`} className="underline">{b.title}</Link><span className="block text-xs text-muted">{b.invoice_no}</span></td>
                      <td className="hidden text-right sm:table-cell"><Money k={b.total_kobo} /></td>
                      <td className="hidden text-right sm:table-cell"><Money k={b.paid_kobo} /></td>
                      <td className="text-right"><Money k={Number(b.total_kobo) - Number(b.paid_kobo)} strong /></td>
                      <td><InvoiceChip i={b} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>No bills have been issued yet.</Empty>}
          <p className="mt-2 text-sm text-muted">Payments are recorded by the school&apos;s bursar; each one gets a receipt you can download from the bill.</p>
        </Section>
      ) : null}

      {features.has("messaging") ? (
        <Section title="Latest announcements to you" aside={<Link href="/announcements" className="text-sm font-semibold text-teal underline">All announcements</Link>}>
          {notices.length ? (
            <ul className="divide-y divide-rule">
              {notices.map((n) => (
                <li key={n.id} className="py-2">
                  <Link href={`/announcements/${n.id}`} className={`underline ${n.read_at ? "" : "font-bold"}`}>{n.title}</Link>
                  <span className="block text-sm text-muted">{formatDateTime(n.published_at)}{!n.read_at ? " · New" : ""}</span>
                </li>
              ))}
            </ul>
          ) : <Empty>No announcements yet.</Empty>}
        </Section>
      ) : null}
    </>
  );
}
