import type { Metadata } from "next";
import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { rows } from "@/lib/db";
import { currentTerm } from "@/lib/academics-data";
import { LEVEL_LABELS, studentName, type Level } from "@/lib/school";
import { requireSchoolUser, contextOf, getSchoolFeatures } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { auditLogs, memberships, schools, features as featuresT, plans } from "@/lib/db/schema";
import { MODULES, canUseModule, moduleHref } from "@/lib/features";
import { ROLE_LABELS, roleCan, type SchoolRole } from "@/lib/permissions";
import { Notice, PageHeader, Section, Stat, StatRow, formatDateTime, formatDate } from "@/components/ui";

export const metadata: Metadata = { title: "Dashboard" };

export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const me = await requireSchoolUser("dashboard.view");
  const role = me.membership.role;
  const enabled = await getSchoolFeatures(me.membership.schoolId);
  const sp = await searchParams;

  const data = await withContext(contextOf(me), async (tx) => {
    const [school] = await tx
      .select({ name: schools.name, status: schools.status, plan: plans.name, ends: schools.subscriptionEndsOn })
      .from(schools).innerJoin(plans, eq(plans.key, schools.planKey));
    const counts = await tx
      .select({ role: memberships.role, n: sql<number>`count(*)::int` })
      .from(memberships).where(eq(memberships.status, "active")).groupBy(memberships.role);
    const feats = await tx.select().from(featuresT).orderBy(featuresT.sortOrder);
    const recent = roleCan(role, "audit.view")
      ? await tx.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(6)
      : [];
    const academics = enabled.has("academics");
    const term = academics ? await currentTerm(tx) : undefined;
    const levels = academics && role !== "parent" && role !== "teacher" ? await rows<{ level: Level | null; n: number }>(tx, sql`
      select c.level, count(*)::int n from students s
      left join enrollments e on e.student_id = s.id and e.status = 'active'
      left join class_arms a on a.id = e.class_arm_id left join classes c on c.id = a.class_id
      where s.status = 'active' group by c.level`) : [];
    const staffCount = academics && role === "school_admin"
      ? (await rows<{ n: number }>(tx, sql`select count(*)::int n from staff where status <> 'exited'`))[0].n : 0;
    // Teachers: the arms they teach this session (Row-Level Security limits the students counted).
    const myClasses = academics && role === "teacher" ? await rows<{ arm_id: string; arm: string; role: string; students: number }>(tx, sql`
      with mine as (
        select ct.class_arm_id, 'Class teacher' as role, ct.session_id from class_teacher_assignments ct where ct.staff_id = app.current_staff_id()
        union all
        select sa.class_arm_id, s.name, sa.session_id from subject_teacher_assignments sa join subjects s on s.id = sa.subject_id
        where sa.staff_id = app.current_staff_id())
      select m.class_arm_id as arm_id, c.name || ' ' || a.name as arm, string_agg(m.role, ', ' order by m.role = 'Class teacher' desc, m.role) as role,
             (select count(*)::int from enrollments e where e.class_arm_id = m.class_arm_id and e.status = 'active') as students
      from mine m join academic_sessions x on x.id = m.session_id and x.status = 'active'
      join class_arms a on a.id = m.class_arm_id join classes c on c.id = a.class_id
      group by m.class_arm_id, c.name, a.name, c.sort_order order by c.sort_order, a.name`) : [];
    // Parents: their own children (Row-Level Security returns no one else).
    const children = academics && role === "parent" ? await rows<{ id: string; first_name: string; middle_name: string; last_name: string; admission_no: string; arm: string | null; status: string }>(tx, sql`
      select s.id, s.first_name, s.middle_name, s.last_name, s.admission_no, s.status, c.name || ' ' || a.name as arm
      from students s left join enrollments e on e.student_id = s.id and e.status = 'active'
      left join class_arms a on a.id = e.class_arm_id left join classes c on c.id = a.class_id
      order by s.date_of_birth`) : [];
    return { school, counts, feats, recent, term, levels, staffCount, myClasses, children };
  });
  const activeStudents = data.levels.reduce((n, l) => n + l.n, 0);

  const count = (r: SchoolRole) => data.counts.find((c) => c.role === r)?.n ?? 0;
  const myModules = MODULES.filter((m) => canUseModule(m, (p) => roleCan(role, p)) && (!m.feature || enabled.has(m.feature)));
  const first = me.fullName.split(" ").slice(-2).join(" ");

  return (
    <>
      <PageHeader
        title={role === "parent" ? `Welcome, ${first}` : `Good day, ${first}`}
        intro={`${data.school.name} · ${ROLE_LABELS[role]}`}
      />
      {sp.denied ? <Notice tone="error">You do not have access to that page. The server refused the request.</Notice> : null}
      {sp.nofeature ? <Notice tone="warn">That part of Termly is not included in your school&apos;s plan. Contact the Termly team to add it.</Notice> : null}
      {data.school.status === "trial" ? (
        <Notice tone="warn">This school is on a trial of the {data.school.plan} plan{data.school.ends ? ` until ${formatDate(data.school.ends)}` : ""}.</Notice>
      ) : null}

      {data.term ? (
        <p className="mb-4 text-sm text-muted">Current term: <b className="text-ink">{data.term.name}, {data.term.session}</b> · {formatDate(data.term.starts_on)} to {formatDate(data.term.ends_on)}{data.term.next_term_begins_on ? ` · next term begins ${formatDate(data.term.next_term_begins_on)}` : ""}</p>
      ) : enabled.has("academics") && role === "school_admin" ? (
        <Notice tone="warn">No term is current. <Link href="/academics" className="underline">Set the current term</Link>.</Notice>
      ) : null}

      {role === "school_admin" ? (
        <StatRow>
          <Stat value={activeStudents} label="Active students" />
          {(["nursery", "primary", "junior_secondary", "senior_secondary"] as Level[]).map((l) => {
            const n = data.levels.find((x) => x.level === l)?.n;
            return n ? <Stat key={l} value={n} label={LEVEL_LABELS[l]} /> : null;
          })}
          <Stat value={data.staffCount} label="Staff" />
          <Stat value={count("teacher")} label="Teacher sign-ins" />
          <Stat value={count("parent")} label="Parent sign-ins" />
          <Stat value={data.school.plan} label="Plan" note={`${enabled.size} of ${data.feats.length} features`} />
        </StatRow>
      ) : null}
      {role === "bursar" && enabled.has("academics") ? (
        <StatRow>
          <Stat value={activeStudents} label="Active students" />
          {(["nursery", "primary", "junior_secondary", "senior_secondary"] as Level[]).map((l) => {
            const n = data.levels.find((x) => x.level === l)?.n;
            return n ? <Stat key={l} value={n} label={LEVEL_LABELS[l]} /> : null;
          })}
        </StatRow>
      ) : null}

      {role === "teacher" ? (
        <Section title="My classes this session">
          {data.myClasses.length === 0 ? <p className="text-muted">You have no classes assigned yet. Your school administrator assigns them.</p> : (
            <ul>
              {data.myClasses.map((c) => (
                <li key={c.arm_id} className="flex items-center justify-between gap-3 border-b border-rule py-2.5">
                  <span><b>{c.arm}</b> · {c.students} students<br /><span className="text-sm text-muted">{c.role}</span></span>
                  <Link href={`/students?arm=${c.arm_id}`} className="btn btn-ghost btn-sm flex-none">Students</Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}

      {role === "parent" && enabled.has("academics") ? (
        <Section title="My children">
          {data.children.length === 0 ? <p className="text-muted">No children are linked to your account at this school yet. Please contact the school.</p> : (
            <ul>
              {data.children.map((c) => (
                <li key={c.id} className="border-b border-rule py-2.5">
                  <b>{studentName(c)}</b> · {c.arm ?? "not in a class"}<br /><span className="text-sm text-muted">{c.admission_no}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-sm text-muted">Results, attendance and fees for each child will appear here as those parts of Termly are switched on.</p>
        </Section>
      ) : null}

      <div className="grid gap-x-8 lg:grid-cols-2">
        <Section title={role === "parent" ? "What you will be able to see" : "Your modules"}>
          <ul>
            {myModules.map((m) => (
              <li key={m.slug} className="flex items-center justify-between gap-3 border-b border-rule py-2.5">
                <span className="min-w-0"><b>{m.label}</b><br /><span className="text-sm text-muted">{m.blurb}</span></span>
                <Link href={moduleHref(m)} className="btn btn-ghost btn-sm flex-none">Open</Link>
              </li>
            ))}
            {myModules.length === 0 ? <li className="py-2 text-muted">No modules are available for your role yet.</li> : null}
          </ul>
        </Section>

        {roleCan(role, "school.edit") ? (
          <Section title="Features on your plan">
            <ul>
              {data.feats.map((f) => (
                <li key={f.key} className="flex items-center justify-between gap-2 border-b border-rule py-2.5">
                  <span>{f.name}</span>
                  {enabled.has(f.key as never) ? <span className="chip chip-ok">Included</span> : <span className="chip">Not on plan</span>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-sm text-muted">To add a feature, contact the Termly team.</p>
          </Section>
        ) : null}

        {data.recent.length ? (
          <Section title="Recent activity" aside={<Link href="/activity" className="text-sm font-semibold text-teal underline">All activity</Link>}>
            <ul>
              {data.recent.map((a) => (
                <li key={a.id} className="border-b border-rule py-2.5">
                  <b>{a.summary || a.action}</b>
                  <br /><span className="text-sm text-muted">{a.actorName} · {formatDateTime(a.createdAt)}</span>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
      </div>
    </>
  );
}
