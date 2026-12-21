import type { Metadata } from "next";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { activeTerm, attendancePercent, dayProblem, flagPercent, latestSchoolDay, MARK_LABELS, MARK_SHORT, MARKS, type Mark } from "@/lib/attendance";
import { staffName, todayLagos } from "@/lib/school";
import { ActionForm } from "@/components/action-form";
import { Empty, Notice, PageHeader, Section, formatDate } from "@/components/ui";
import { saveStaffAttendance } from "@/app/actions/attendance";
import { AttendanceTabs, MarkChip, Percent } from "../tabs";
import { MarkAll } from "../register/mark-all";

export const metadata: Metadata = { title: "Staff attendance" };

type StaffRow = { id: number; title: string; first_name: string; last_name: string; staff_no: string; position: string | null };

export default async function StaffAttendancePage({ searchParams }: PageProps<"/attendance/staff">) {
  const me = await requireSchoolUser("staff.manage");
  await requireFeature(me, "attendance");
  const sp = await searchParams;
  const asked = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : null;

  const data = await withContext(contextOf(me), async (tx) => {
    const term = await activeTerm(tx);
    if (!term) return null;
    const date = asked ?? (await latestSchoolDay(tx, term)) ?? todayLagos();
    const problem = await dayProblem(tx, term.id, date);
    const staff = await rows<StaffRow>(tx, sql`
      select st.id, st.title, st.first_name, st.last_name, st.staff_no, p.name as position
      from staff st left join positions p on p.id = st.position_id
      where st.status <> 'exited' and (st.employed_on is null or st.employed_on <= ${date}::date)
      order by st.last_name, st.first_name`);
    const marks = await rows<{ staff_id: number; status: Mark; note: string }>(tx, sql`
      select staff_id, status, note from staff_attendance where taken_on = ${date}::date`);
    const totals = await rows<{ staff_id: number; days: number; present: number; absent: number; late: number; excused: number }>(tx, sql`
      select staff_id, count(*)::int days,
             count(*) filter (where status = 'present')::int present, count(*) filter (where status = 'absent')::int absent,
             count(*) filter (where status = 'late')::int late, count(*) filter (where status = 'excused')::int excused
      from staff_attendance where term_id = ${term.id} group by staff_id`);
    return { term, date, problem, staff, marks, totals, flag: await flagPercent(tx) };
  });

  if (!data) return <><PageHeader title="Attendance" /><Empty>There is no current term.</Empty></>;
  const markOf = (id: number) => data.marks.find((m) => m.staff_id === id);

  return (
    <>
      <PageHeader title="Attendance" intro={`Staff attendance · ${data.term.name}, ${data.term.session}`} />
      <AttendanceTabs current="/attendance/staff" role={me.membership.role} />

      <form className="mb-4 flex flex-wrap items-end gap-3" method="get">
        <div>
          <label htmlFor="date" className="label">Day</label>
          <input id="date" name="date" type="date" defaultValue={data.date} min={data.term.starts_on} max={data.term.ends_on} className="input" />
        </div>
        <button className="btn btn-ghost">Show</button>
        <span className="pb-2 text-sm text-muted">{formatDate(data.date)}</span>
      </form>
      {data.problem ? <Notice tone="warn">{data.problem}.</Notice> : data.marks.length === 0 ? <Notice tone="warn">Staff attendance for this day has not been recorded yet.</Notice> : null}

      <Section title={`Staff register, ${formatDate(data.date)}`}>
        {data.staff.length === 0 ? <Empty>No staff records yet.</Empty> : data.problem ? (
          <div className="tbl-wrap max-w-full overflow-x-auto">
            <table className="tbl"><thead><tr><th>Staff</th><th>Mark</th><th>Note</th></tr></thead>
              <tbody>{data.staff.map((s) => { const m = markOf(s.id); return (
                <tr key={s.id}><td><b>{staffName(s)}</b></td><td>{m ? <MarkChip mark={m.status} /> : "—"}</td><td className="text-sm">{m?.note}</td></tr>); })}</tbody>
            </table>
          </div>
        ) : (
          <ActionForm action={saveStaffAttendance} submit={data.marks.length ? "Save corrections" : "Save staff attendance"} resetOnSuccess={false} className="grid gap-3">
            <input type="hidden" name="date" value={data.date} />
            <div><MarkAll /></div>
            <ol className="divide-y divide-rule border-y border-rule">
              {data.staff.map((s) => {
                const m = markOf(s.id);
                return (
                  <li key={s.id} className="grid gap-2 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,14rem)] sm:items-center">
                    <div><b>{staffName(s)}</b> <span className="text-sm text-muted">{s.staff_no}{s.position ? ` · ${s.position}` : ""}</span></div>
                    <fieldset className="flex gap-1" aria-label={`Mark for ${staffName(s)}`}>
                      {MARKS.map((k) => (
                        <label key={k} className="mark-opt" title={MARK_LABELS[k]}>
                          <input type="radio" name={`s_${s.id}`} value={k} defaultChecked={(m?.status ?? "present") === k} className="sr-only" />
                          <span className={`mark mark-${k}`}>{MARK_SHORT[k]}</span>
                          <span className="sr-only">{MARK_LABELS[k]}</span>
                        </label>
                      ))}
                    </fieldset>
                    <input name={`n_${s.id}`} defaultValue={m?.note ?? ""} maxLength={200} placeholder="Note (optional)" aria-label={`Note for ${staffName(s)}`} className="input min-h-9 py-1 text-sm" />
                  </li>
                );
              })}
            </ol>
          </ActionForm>
        )}
      </Section>

      <Section title="This term so far">
        <div className="tbl-wrap max-w-full overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Staff</th><th className="text-right">Days</th><th className="text-right">Present</th><th className="text-right">Absent</th><th className="text-right">Late</th><th className="text-right">Excused</th><th className="text-right">Attendance</th></tr></thead>
            <tbody>
              {data.staff.map((s) => {
                const t = data.totals.find((x) => x.staff_id === s.id) ?? { days: 0, present: 0, absent: 0, late: 0, excused: 0 };
                return (
                  <tr key={s.id}>
                    <td><b>{staffName(s)}</b></td>
                    <td className="text-right tabular-nums">{t.days}</td>
                    <td className="text-right tabular-nums">{t.present}</td>
                    <td className="text-right tabular-nums">{t.absent}</td>
                    <td className="text-right tabular-nums">{t.late}</td>
                    <td className="text-right tabular-nums">{t.excused}</td>
                    <td className="text-right"><Percent value={attendancePercent(t)} flag={data.flag} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
