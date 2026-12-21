import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, one } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { parseId } from "@/lib/ids";
import { allTerms, attendancePercent, flagPercent, myArms, studentSummaries } from "@/lib/attendance";
import { studentName, todayLagos } from "@/lib/school";
import { Empty, PageHeader, Stat, StatRow, formatDate } from "@/components/ui";
import { AttendanceTabs, Percent } from "../tabs";

export const metadata: Metadata = { title: "Attendance summary" };

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function SummaryPage({ searchParams }: PageProps<"/attendance/summary">) {
  const me = await requireSchoolUser("attendance.view");
  await requireFeature(me, "attendance");
  const sp = await searchParams;

  const data = await withContext(contextOf(me), async (tx) => {
    const terms = await allTerms(tx);
    const term = terms.find((t) => t.id === parseId(sp.term)) ?? terms.find((t) => t.status === "active") ?? terms[0];
    if (!term) return null;
    const today = todayLagos();
    const termEnd = term.ends_on < today ? term.ends_on : today;
    const from = isDay(sp.from) && sp.from >= term.starts_on && sp.from <= term.ends_on ? sp.from : term.starts_on;
    const to = isDay(sp.to) && sp.to >= from && sp.to <= term.ends_on ? sp.to : termEnd < from ? from : termEnd;
    const arms = await myArms(tx, term);
    const armId = arms.find((a) => a.id === parseId(sp.arm))?.id ?? null;
    const list = (await studentSummaries(tx, from, to, armId)).map((s) => ({ ...s, pct: attendancePercent(s) }));
    if (sp.sort === "lowest") list.sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101));
    const flag = await flagPercent(tx);
    const days = (await one<{ n: number }>(tx, sql`
      select count(distinct taken_on)::int n from attendance_registers
      where taken_on between ${from}::date and ${to}::date and (${armId}::bigint is null or class_arm_id = ${armId}::bigint)`))?.n ?? 0;
    return { terms, term, from, to, arms, armId, list, flag, days };
  });

  if (!data) return <><PageHeader title="Attendance" /><Empty>No terms have been set up yet.</Empty></>;
  const { list, flag } = data;
  const totals = list.reduce((t, s) => ({
    days: t.days + s.days, present: t.present + s.present, absent: t.absent + s.absent, late: t.late + s.late, excused: t.excused + s.excused,
  }), { days: 0, present: 0, absent: 0, late: 0, excused: 0 });
  const overall = attendancePercent(totals);
  const flagged = list.filter((s) => s.pct !== null && s.pct < flag).length;
  const isTeacher = me.membership.role === "teacher";

  return (
    <>
      <PageHeader title="Attendance" intro="Totals per student for a class and period." />
      <AttendanceTabs current="/attendance/summary" role={me.membership.role} />

      <form method="get" className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto] lg:items-end">
        <div>
          <label htmlFor="term" className="label">Term</label>
          <select id="term" name="term" defaultValue={data.term.id} className="input">
            {data.terms.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.session}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="arm" className="label">Class</label>
          <select id="arm" name="arm" defaultValue={data.armId ?? ""} className="input">
            <option value="">{isTeacher ? "All my classes" : "All classes"}</option>
            {data.arms.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="from" className="label">From</label>
          <input id="from" name="from" type="date" defaultValue={data.from} className="input" />
        </div>
        <div>
          <label htmlFor="to" className="label">To</label>
          <input id="to" name="to" type="date" defaultValue={data.to} className="input" />
        </div>
        <div>
          <label htmlFor="sort" className="label">Order</label>
          <select id="sort" name="sort" defaultValue={sp.sort === "lowest" ? "lowest" : ""} className="input">
            <option value="">By name</option>
            <option value="lowest">Lowest attendance first</option>
          </select>
        </div>
        <button className="btn">Show</button>
      </form>
      <p className="mb-3 text-sm text-muted">{formatDate(data.from)} to {formatDate(data.to)} · dates outside the chosen term are ignored.</p>

      <StatRow>
        <Stat value={list.length} label="Students" />
        <Stat value={data.days} label="School days with registers" />
        <Stat value={overall === null ? "—" : `${overall.toFixed(1)}%`} label="Overall attendance" />
        <Stat value={totals.absent} label="Absences" />
        <Stat value={totals.late} label="Late arrivals" />
        <Stat value={flagged} label={`Below ${flag}%`} note={flagged ? "flagged" : undefined} />
      </StatRow>

      {list.length === 0 ? <Empty>No attendance has been recorded for this choice yet.</Empty> : (
        <div className="tbl-wrap max-w-full overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr><th>Student</th><th>Class</th><th className="text-right">Days</th><th className="text-right">Present</th><th className="text-right">Absent</th><th className="text-right">Late</th><th className="text-right">Excused</th><th className="text-right">Attendance</th></tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.student_id}>
                  <td><Link href={`/students/${s.student_id}`} className="font-semibold text-teal underline">{studentName(s)}</Link><br /><span className="text-sm text-muted">{s.admission_no}</span></td>
                  <td className="whitespace-nowrap">{s.arm}</td>
                  <td className="text-right tabular-nums">{s.days}</td>
                  <td className="text-right tabular-nums">{s.present}</td>
                  <td className="text-right tabular-nums">{s.absent}</td>
                  <td className="text-right tabular-nums">{s.late}</td>
                  <td className="text-right tabular-nums">{s.excused}</td>
                  <td className="text-right"><Percent value={s.pct} flag={flag} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-sm text-muted">Attendance = (present + late) ÷ (days marked − excused). Students below {flag}% are flagged in red.</p>
    </>
  );
}
