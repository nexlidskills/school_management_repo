import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import {
  activeTerm, attendancePercent, dayProblem, flagPercent, latestSchoolDay, myArms, studentSummaries,
} from "@/lib/attendance";
import { studentName, todayLagos } from "@/lib/school";
import { Empty, Notice, PageHeader, Section, Stat, StatRow, formatDate, formatDateTime } from "@/components/ui";
import { AttendanceTabs, Percent } from "./tabs";

export const metadata: Metadata = { title: "Attendance" };

type RegisterInfo = {
  class_arm_id: number; taken_by_name: string; created_at: string; updated_at: string;
  present: number; absent: number; late: number; excused: number;
};

export default async function AttendancePage({ searchParams }: PageProps<"/attendance">) {
  const me = await requireSchoolUser("attendance.view");
  await requireFeature(me, "attendance");
  const sp = await searchParams;
  const asked = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : null;

  const data = await withContext(contextOf(me), async (tx) => {
    const term = await activeTerm(tx);
    if (!term) return null;
    const date = asked ?? (await latestSchoolDay(tx, term)) ?? todayLagos();
    const problem = await dayProblem(tx, term.id, date);
    const arms = await myArms(tx, term);
    const registers = await rows<RegisterInfo>(tx, sql`
      select g.class_arm_id, g.taken_by_name, g.created_at, g.updated_at,
             count(*) filter (where r.status = 'present')::int as present,
             count(*) filter (where r.status = 'absent')::int as absent,
             count(*) filter (where r.status = 'late')::int as late,
             count(*) filter (where r.status = 'excused')::int as excused
      from attendance_registers g left join attendance_records r on r.register_id = g.id
      where g.taken_on = ${date}::date group by g.id`);
    const to = date < term.ends_on ? (date > todayLagos() ? todayLagos() : date) : term.ends_on;
    const flag = await flagPercent(tx);
    const low = (await studentSummaries(tx, term.starts_on, to))
      .map((s) => ({ ...s, pct: attendancePercent(s) }))
      .filter((s) => s.pct !== null && s.pct < flag)
      .sort((a, b) => a.pct! - b.pct!);
    return { term, date, problem, arms, registers, flag, low, to };
  });

  if (!data) {
    return (
      <>
        <PageHeader title="Attendance" />
        <AttendanceTabs current="/attendance" role={me.membership.role} />
        <Empty>There is no current term. An administrator sets it under Classes and subjects.</Empty>
      </>
    );
  }
  const { term, date, arms, registers } = data;
  const reg = (armId: number) => registers.find((r) => r.class_arm_id === armId);
  const withStudents = arms.filter((a) => a.students > 0);
  const taken = withStudents.filter((a) => reg(a.id)).length;
  const sum = (k: "present" | "absent" | "late" | "excused") =>
    registers.filter((r) => arms.some((a) => a.id === r.class_arm_id)).reduce((n, r) => n + r[k], 0);
  const isAdmin = me.membership.role === "school_admin";

  return (
    <>
      <PageHeader title="Attendance" intro={`${term.name}, ${term.session} · ${formatDate(term.starts_on)} to ${formatDate(term.ends_on)}`} />
      <AttendanceTabs current="/attendance" role={me.membership.role} />

      <form className="mb-4 flex flex-wrap items-end gap-3" method="get">
        <div>
          <label htmlFor="date" className="label">Day</label>
          <input id="date" name="date" type="date" defaultValue={date} min={term.starts_on} max={term.ends_on} className="input" />
        </div>
        <button className="btn btn-ghost">Show</button>
        <span className="pb-2 text-sm text-muted">{formatDate(date)}</span>
      </form>
      {data.problem ? <Notice tone="warn">{data.problem}.</Notice> : null}

      <StatRow>
        <Stat value={`${taken} of ${withStudents.length}`} label="Registers taken" note={taken < withStudents.length && !data.problem ? `${withStudents.length - taken} not taken` : undefined} />
        <Stat value={sum("present")} label="Present" />
        <Stat value={sum("absent")} label="Absent" />
        <Stat value={sum("late")} label="Late" />
        <Stat value={sum("excused")} label="Excused" />
      </StatRow>

      <Section title={isAdmin ? "Class registers" : "My classes"}>
        {arms.length === 0 ? <Empty>You are not assigned to any class this session.</Empty> : (
          <div className="tbl-wrap max-w-full overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Class</th><th>Class teacher</th><th className="text-right">Students</th><th>Register</th><th className="text-right">P</th><th className="text-right">A</th><th className="text-right">L</th><th className="text-right">E</th><th></th></tr></thead>
              <tbody>
                {arms.map((a) => {
                  const r = reg(a.id);
                  const href = `/attendance/register?arm=${a.id}&date=${date}`;
                  return (
                    <tr key={a.id}>
                      <td className="whitespace-nowrap"><b>{a.label}</b></td>
                      <td>{a.class_teacher ?? <span className="text-muted">none</span>}</td>
                      <td className="text-right tabular-nums">{a.students}</td>
                      <td>
                        {r ? <span className="text-sm">Taken by {r.taken_by_name}<br /><span className="text-muted">{formatDateTime(r.created_at)}{r.updated_at !== r.created_at && new Date(r.updated_at).getTime() - new Date(r.created_at).getTime() > 60000 ? ` · corrected ${formatDateTime(r.updated_at)}` : ""}</span></span>
                          : a.students === 0 ? <span className="text-muted">No students</span>
                          : data.problem ? <span className="text-muted">—</span>
                          : <span className="chip chip-wait">Not taken</span>}
                      </td>
                      <td className="text-right tabular-nums">{r?.present ?? ""}</td>
                      <td className="text-right tabular-nums">{r?.absent ?? ""}</td>
                      <td className="text-right tabular-nums">{r?.late ?? ""}</td>
                      <td className="text-right tabular-nums">{r?.excused ?? ""}</td>
                      <td className="whitespace-nowrap text-right">
                        {a.students === 0 ? null : a.can_take && !data.problem
                          ? <Link href={href} className={`btn btn-sm ${r ? "btn-ghost" : ""}`}>{r ? "Correct" : "Take register"}</Link>
                          : r ? <Link href={href} className="btn btn-ghost btn-sm">View</Link> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {me.membership.role === "teacher" ? <p className="mt-2 text-sm text-muted">Only the class teacher (or an administrator) can take a class&apos;s register. Subject teachers can view it.</p> : null}
      </Section>

      <Section title={`Below ${data.flag}% attendance this term`} aside={<Link href="/attendance/summary" className="text-sm text-teal underline">Full summary</Link>}>
        {data.low.length === 0 ? <Empty>No student is below {data.flag}% so far this term.</Empty> : (
          <div className="tbl-wrap max-w-full overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Student</th><th>Class</th><th className="text-right">Days</th><th className="text-right">Absent</th><th className="text-right">Late</th><th className="text-right">Attendance</th></tr></thead>
              <tbody>
                {data.low.map((s) => (
                  <tr key={s.student_id}>
                    <td><Link href={`/students/${s.student_id}`} className="font-semibold text-teal underline">{studentName(s)}</Link><br /><span className="text-sm text-muted">{s.admission_no}</span></td>
                    <td>{s.arm}</td>
                    <td className="text-right tabular-nums">{s.days}</td>
                    <td className="text-right tabular-nums">{s.absent}</td>
                    <td className="text-right tabular-nums">{s.late}</td>
                    <td className="text-right"><Percent value={s.pct} flag={data.flag} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-sm text-muted">Attendance = (present + late) ÷ (days marked − excused), from {formatDate(term.starts_on)} to {formatDate(data.to)}.</p>
      </Section>
    </>
  );
}
