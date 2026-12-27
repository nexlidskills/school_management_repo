import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { requireFeature } from "@/lib/guards";
import { arms as loadArms, currentSession } from "@/lib/academics-data";
import { roleCan } from "@/lib/permissions";
import { formatPhone } from "@/lib/identifiers";
import { LEVEL_LABELS, STUDENT_STATUS_LABELS, ageOn, studentName, todayLagos, type Level } from "@/lib/school";
import { Chip, Empty, PageHeader, Stat, StatRow } from "@/components/ui";
import { Avatar } from "@/components/avatar";
import { pageFrom, pageInfo, pageSql } from "@/lib/paging";
import { Pager } from "@/components/pager";

export const metadata: Metadata = { title: "Students" };

type Row = {
  id: number; admission_no: string; first_name: string; middle_name: string; last_name: string; gender: string; date_of_birth: string | null;
  status: string; arm: string | null; level: Level | null; guardian: string | null; guardian_phone: string | null; has_photo: boolean;
  total_rows: number;
};

const STATUS_CHIP: Record<string, string> = { active: "active", transferred: "off", withdrawn: "removed", graduated: "add-on" };

export default async function StudentsPage({ searchParams }: PageProps<"/students">) {
  const me = await requireSchoolUser("students.view");
  await requireFeature(me, "academics");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const arm = String(parseId(sp.arm) ?? "");
  const status = typeof sp.status === "string" && (sp.status in STUDENT_STATUS_LABELS || sp.status === "all") ? sp.status : "active";
  const page = pageFrom(sp.page);
  const canManage = roleCan(me.membership.role, "students.manage");

  const data = await withContext(contextOf(me), async (tx) => {
    const session = await currentSession(tx);
    const arms = await loadArms(tx, session?.id);
    const like = `%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
    const list = await rows<Row>(tx, sql`
      select s.id, s.admission_no, s.first_name, s.middle_name, s.last_name, s.gender, s.date_of_birth, s.status,
             c.name || ' ' || a.name as arm, c.level,
             g.full_name as guardian, g.phone as guardian_phone,
             exists (select 1 from student_photos p where p.student_id = s.id) as has_photo,
             count(*) over ()::int as total_rows
      from students s
      left join enrollments e on e.student_id = s.id and e.status = 'active'
      left join class_arms a on a.id = e.class_arm_id
      left join classes c on c.id = a.class_id
      left join student_guardians sg on sg.student_id = s.id and sg.is_primary
      left join guardians g on g.id = sg.guardian_id
      where (${status} = 'all' or s.status = ${status})
        and (${arm} = '' or e.class_arm_id::text = ${arm})
        and (${q} = '' or s.first_name || ' ' || s.middle_name || ' ' || s.last_name ilike ${like} or s.admission_no ilike ${like})
      order by c.sort_order nulls last, a.name, s.last_name, s.first_name, s.id
      ${pageSql(page)}`);
    const counts = await rows<{ level: Level | null; n: number }>(tx, sql`
      select c.level, count(*)::int n from students s
      left join enrollments e on e.student_id = s.id and e.status = 'active'
      left join class_arms a on a.id = e.class_arm_id left join classes c on c.id = a.class_id
      where s.status = 'active' group by c.level`);
    return { session, arms, list, counts };
  });

  const total = data.counts.reduce((n, c) => n + c.n, 0);
  const unplaced = data.counts.find((c) => c.level === null)?.n ?? 0;
  const today = todayLagos();

  return (
    <>
      <PageHeader
        title="Students"
        intro={me.membership.role === "teacher" ? "Students in the classes you teach." : `Every student of the school${data.session ? `, session ${data.session.name}` : ""}.`}
        actions={canManage ? <><Link href="/students/import" className="btn btn-ghost">Import a list</Link><Link href="/students/new" className="btn">Admit a student</Link></>
          : roleCan(me.membership.role, "students.submit") ? <Link href="/students/import" className="btn btn-ghost">Send your class list</Link> : null}
      />
      <StatRow>
        <Stat value={total} label="Active students" />
        {(["nursery", "primary", "junior_secondary", "senior_secondary"] as Level[]).map((l) => {
          const n = data.counts.find((c) => c.level === l)?.n;
          return n ? <Stat key={l} value={n} label={LEVEL_LABELS[l]} /> : null;
        })}
        {unplaced ? <Stat value={unplaced} label="Not in a class" note="Place them in a class" /> : null}
      </StatRow>

      <form className="mb-4 grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]" role="search">
        <div>
          <label htmlFor="q" className="label">Name or admission number</label>
          <input id="q" name="q" defaultValue={q} className="input" placeholder="e.g. Eze or GMS/2024" />
        </div>
        <div>
          <label htmlFor="arm" className="label">Class</label>
          <select id="arm" name="arm" defaultValue={arm} className="input">
            <option value="">All classes</option>
            {data.arms.map((a) => <option key={a.id} value={a.id}>{a.label} ({a.students})</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="status" className="label">Status</label>
          <select id="status" name="status" defaultValue={status} className="input">
            {Object.entries(STUDENT_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            <option value="all">All</option>
          </select>
        </div>
        <div className="flex items-end gap-2">
          <button className="btn">Filter</button>
          {q || arm || status !== "active" ? <Link href="/students" className="btn btn-ghost">Clear</Link> : null}
        </div>
      </form>

      {data.list.length === 0 ? <Empty>No students match.</Empty> : (
        <div className="tbl-wrap max-w-full overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Student</th><th>Admission no.</th><th>Class</th><th>Age</th><th>Parent / guardian</th><th>Status</th></tr></thead>
            <tbody>
              {data.list.map((s) => (
                <tr key={s.id}>
                  <td>
                    <Link href={`/students/${s.id}`} className="flex items-center gap-3 font-semibold text-teal underline-offset-2 hover:underline">
                      <Avatar id={s.id} hasPhoto={s.has_photo} initials={`${s.first_name[0]}${s.last_name[0]}`} />
                      {studentName(s)}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap text-sm">{s.admission_no}</td>
                  <td className="whitespace-nowrap">{s.arm ?? <span className="text-muted">—</span>}</td>
                  <td className="text-sm">{s.date_of_birth ? ageOn(s.date_of_birth, today) : "Age ?"} · {s.gender === "male" ? "M" : "F"}</td>
                  <td className="text-sm">{s.guardian ?? "—"}{s.guardian_phone ? <><br /><span className="text-muted">{formatPhone(s.guardian_phone)}</span></> : null}</td>
                  <td><Chip value={STATUS_CHIP[s.status]} label={STUDENT_STATUS_LABELS[s.status]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager info={pageInfo(data.list, page)} path="/students" params={sp} />
        </div>
      )}
    </>
  );
}
