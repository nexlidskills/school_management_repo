import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { rows } from "@/lib/db";
import { currentTerm } from "@/lib/academics-data";
import { activeTerm, attendancePercent, flagPercent, latestSchoolDay, myArms, studentSummaries } from "@/lib/attendance";
import { Percent } from "../attendance/tabs";
import { BATCH_STATUS, ordinal } from "@/lib/results";
import { METHOD_LABELS, naira } from "@/lib/money";
import { inbox } from "@/lib/messaging";
import { monthLabel } from "@/lib/payroll";
import { waitingDecisions } from "@/lib/promotion";
import { pendingClassLists } from "@/lib/import/lists";
import { InstallCard } from "@/components/app-shell";
import { PushCard } from "@/components/push-card";
import { pushPublicKey } from "@/lib/push";
import { LEVEL_LABELS, studentName, type Level } from "@/lib/school";
import { requireSchoolUser, contextOf, getSchoolFeatures } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { auditLogs, memberships, schools, features as featuresT, plans } from "@/lib/db/schema";
import { MODULES, canUseModule, moduleHref } from "@/lib/features";
import { ROLE_LABELS, roleCan, type SchoolRole } from "@/lib/permissions";
import { Notice, PageHeader, Section, Stat, StatRow, formatDateTime, formatDate } from "@/components/ui";
import { ChartCard, ClassBars, FeeRing, QuickActions, TermCalendar, WeekBars, type CalEvent, type QuickAction } from "@/components/dashboard-widgets";
import { todayLagos } from "@/lib/school";

export const metadata: Metadata = { title: "Dashboard" };

export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const me = await requireSchoolUser("dashboard.view");
  const role = me.membership.role;
  const enabled = await getSchoolFeatures(me.membership.schoolId);
  const sp = await searchParams;
  const today = todayLagos();
  const month = typeof sp.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? sp.month : today.slice(0, 7);

  const data = await withContext(contextOf(me), async (tx) => {
    const [school] = await tx
      .select({ name: schools.name, status: schools.status, plan: plans.name, ends: schools.subscriptionEndsOn })
      .from(schools).innerJoin(plans, eq(plans.id, schools.planId));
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
    const intake = academics && role === "school_admin" && term ? (await rows<{ classes: number; admitted: number }>(tx, sql`
      select (select count(distinct e.class_arm_id)::int from enrollments e where e.session_id = ${term.session_id} and e.status = 'active') as classes,
             (select count(*)::int from students where admitted_on between ${term.starts_on}::date and app.lagos_today()) as admitted`))[0] : null;
    const staffCount = academics && role === "school_admin"
      ? (await rows<{ n: number }>(tx, sql`select count(*)::int n from staff where status <> 'exited'`))[0].n : 0;
    // Teachers: the arms they teach this session (Row-Level Security limits the students counted).
    const myClasses = academics && role === "teacher" ? await rows<{ arm_id: number; arm: string; role: string; students: number }>(tx, sql`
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
    const children = academics && role === "parent" ? await rows<{ id: number; first_name: string; middle_name: string; last_name: string; admission_no: string; arm: string | null; status: string }>(tx, sql`
      select s.id, s.first_name, s.middle_name, s.last_name, s.admission_no, s.status, c.name || ' ' || a.name as arm
      from students s left join enrollments e on e.student_id = s.id and e.status = 'active'
      left join class_arms a on a.id = e.class_arm_id left join classes c on c.id = a.class_id
      order by s.date_of_birth`) : [];
    // Attendance on the latest school day, and students below the flag this term.
    const attTerm = enabled.has("attendance") && enabled.has("academics") && role !== "bursar" ? await activeTerm(tx) : undefined;
    const att = attTerm ? await (async () => {
      const day = await latestSchoolDay(tx, attTerm);
      const flag = await flagPercent(tx);
      const termTo = day ?? attTerm.starts_on;
      const summaries = await studentSummaries(tx, attTerm.starts_on, termTo);
      if (role === "parent") return { day, flag, summaries, arms: [], taken: [] as number[], absent: 0 };
      const arms = (await myArms(tx, attTerm)).filter((a) => a.students > 0);
      const regs = day ? await rows<{ class_arm_id: number; absent: number }>(tx, sql`
        select g.class_arm_id, count(*) filter (where r.status = 'absent')::int absent
        from attendance_registers g left join attendance_records r on r.register_id = g.id
        where g.taken_on = ${day}::date group by g.class_arm_id`) : [];
      const mine = regs.filter((r) => arms.some((a) => a.id === r.class_arm_id));
      return { day, flag, summaries, arms, taken: mine.map((r) => r.class_arm_id), absent: mine.reduce((n, r) => n + r.absent, 0) };
    })() : null;
    // Results: report cards for parents; the approval queue for the principal; work waiting for teachers.
    const results = enabled.has("results") && role !== "bursar";
    const cards = results && role === "parent" ? await rows<{ id: number; student_id: number; term: string; label: string; average: string | null; position: string | null; class_size: string | null }>(tx, sql`
      select rc.id, rc.student_id, t.name || ', ' || s.name as term, v.snapshot -> 'class' ->> 'name' as label,
             v.snapshot -> 'summary' ->> 'average' as average, v.snapshot -> 'summary' ->> 'position' as position,
             v.snapshot -> 'summary' ->> 'class_size' as class_size
      from report_cards rc join terms t on t.id = rc.term_id join academic_sessions s on s.id = t.session_id
      join report_card_versions v on v.report_card_id = rc.id and v.version = rc.latest_version
      order by t.starts_on desc`) : [];
    const resultQueue = results && role !== "parent" ? await rows<{ status: string; n: number }>(tx, sql`
      select b.status, count(*)::int as n from class_result_batches b join terms t on t.id = b.term_id
      where t.status = 'active' group by b.status`) : [];
    const sheetQueue = results && role === "teacher" ? (await rows<{ to_review: number; returned: number; to_submit: number }>(tx, sql`
      select count(*) filter (where sh.status = 'draft' and app.is_subject_teacher_for(sh.class_arm_id, sh.term_id, sh.subject_id))::int as to_submit,
             count(*) filter (where sh.status = 'submitted' and app.is_class_teacher_for(sh.class_arm_id, sh.term_id))::int as to_review,
             count(*) filter (where sh.status = 'returned' and app.is_subject_teacher_for(sh.class_arm_id, sh.term_id, sh.subject_id))::int as returned
      from score_sheets sh join terms t on t.id = sh.term_id where t.status = 'active'`))[0] : null;
    // Fees: the current term's totals for finance staff; each child's balance for parents.
    const fin = enabled.has("finance") && (role === "school_admin" || role === "bursar") ? (await rows<{
      billed: number; paid: number; bills: number; owing: number; today: number; pending_adj: number; pending_rev: number }>(tx, sql`
      select coalesce(sum(i.total_kobo), 0)::bigint as billed, coalesce(sum(i.paid_kobo), 0)::bigint as paid, count(i.id)::int as bills,
             count(i.id) filter (where i.paid_kobo < i.total_kobo)::int as owing,
             (select coalesce(sum(amount_kobo), 0) from payments where status = 'valid' and received_on = app.lagos_today())::bigint as today,
             (select count(*) from fee_adjustments where status = 'pending')::int as pending_adj,
             (select count(*) from payment_reversals where status = 'pending')::int as pending_rev
      from terms t left join invoices i on i.term_id = t.id and i.status = 'issued' where t.status = 'active'`))[0] : null;
    const balances = enabled.has("finance") && role === "parent" ? await rows<{ student_id: number; billed: number; paid: number; latest: number | null }>(tx, sql`
      select student_id, sum(total_kobo)::bigint as billed, sum(paid_kobo)::bigint as paid,
             (array_agg(id order by issued_on desc, id desc))[1] as latest
      from invoices where status = 'issued' group by student_id`) : [];
    // Recent money in and out for finance staff.
    const payments = enabled.has("finance") && (role === "school_admin" || role === "bursar") ? await rows<{ id: number; receipt_no: string; student: string; amount_kobo: number; received_on: string; method: string }>(tx, sql`
      select p.id, p.receipt_no, s.first_name || ' ' || s.last_name as student, p.amount_kobo, p.received_on, p.method
      from payments p join students s on s.id = p.student_id where p.status = 'valid' order by p.received_on desc, p.id desc limit 5`) : [];
    const expensesRecent = enabled.has("expenses") && (role === "school_admin" || role === "bursar") ? await rows<{ id: number; expense_no: string; description: string; amount_kobo: number; spent_on: string; payment_status: string }>(tx, sql`
      select id, expense_no, description, amount_kobo, spent_on, payment_status from expenses where status = 'valid'
      order by spent_on desc, id desc limit 5`) : [];
    // Announcements: the latest unread ones addressed to this person.
    const notices = enabled.has("messaging") && roleCan(role, "announcements.view") ? await inbox(tx, { unreadOnly: true, limit: 3 }) : [];
    // Payroll and spending for the bursar and administrators; the latest own payslip for staff.
    const payStaff = role === "school_admin" || role === "bursar";
    const runs = enabled.has("hr_payroll") && payStaff ? await rows<{ id: number; period: string; status: string; net_kobo: number; prepared_by: number | null }>(tx, sql`
      select id, period::text, status, net_kobo, prepared_by from payroll_runs where status in ('draft','approved') order by period`) : [];
    const spend = enabled.has("expenses") && payStaff ? (await rows<{ spent: number; unpaid: number; unpaid_n: number }>(tx, sql`
      select coalesce(sum(e.amount_kobo), 0)::bigint as spent,
             coalesce(sum(e.amount_kobo) filter (where e.payment_status = 'unpaid'), 0)::bigint as unpaid,
             count(*) filter (where e.payment_status = 'unpaid')::int as unpaid_n
      from expenses e, terms t where t.status = 'active' and e.status = 'valid' and e.spent_on between t.starts_on and t.ends_on`))[0] : null;
    const slip = enabled.has("hr_payroll") && roleCan(role, "payslips.own") ? (await rows<{ id: number; period: string; net_kobo: number }>(tx, sql`
      select id, period::text, net_kobo from payslips where id = any (app.my_payslip_ids()) order by period desc limit 1`))[0] ?? null : null;
    // End of session: the promotion list, for administrators in the third term.
    const promo = enabled.has("academics") && role === "school_admin" ? await waitingDecisions(tx) : null;
    const classListsWaiting = academics && roleCan(role, "students.manage") ? await pendingClassLists(tx) : 0;
    // Charts: attendance week by week this term, and pupils in each class (administrators and the bursar).
    const weeks = attTerm && role === "school_admin" ? await rows<{ wk: string; ok: number; base: number }>(tx, sql`
      select date_trunc('week', g.taken_on)::date::text as wk,
             count(*) filter (where r.status in ('present','late'))::int as ok,
             count(*) filter (where r.status <> 'excused')::int as base
      from attendance_registers g join attendance_records r on r.register_id = g.id
      where g.taken_on between ${attTerm.starts_on}::date and ${attTerm.ends_on}::date
      group by 1 order by 1`) : [];
    const byClass = academics && (role === "school_admin" || role === "bursar") ? await rows<{ label: string; n: number }>(tx, sql`
      select c.name as label, count(*)::int as n
      from enrollments e join class_arms a on a.id = e.class_arm_id join classes c on c.id = a.class_id
      join academic_sessions x on x.id = e.session_id and x.status = 'active'
      join students s on s.id = e.student_id and s.status = 'active'
      where e.status = 'active' group by c.name, c.sort_order order by c.sort_order`) : [];
    // Calendar: term dates and holidays around the month shown.
    const calTerms = academics ? await rows<{ name: string; starts_on: string; ends_on: string; next_term_begins_on: string | null }>(tx, sql`
      select t.name, t.starts_on::text, t.ends_on::text, t.next_term_begins_on::text from terms t
      where t.ends_on >= (${month + "-01"}::date - interval '6 months') and t.starts_on <= (${month + "-01"}::date + interval '12 months')`) : [];
    const holidays = await rows<{ name: string; starts_on: string; ends_on: string }>(tx, sql`
      select name, starts_on::text, ends_on::text from school_holidays
      where ends_on >= (${month + "-01"}::date - interval '6 months') and starts_on <= (${month + "-01"}::date + interval '12 months')`);
    return { weeks, byClass, calTerms, holidays, classListsWaiting, school, counts, feats, recent, term, levels, staffCount, myClasses, children, att, cards, resultQueue, sheetQueue, fin, balances, notices, runs, spend, slip, promo, intake, payments, expensesRecent };
  });
  const activeStudents = data.levels.reduce((n, l) => n + l.n, 0);

  const count = (r: SchoolRole) => data.counts.find((c) => c.role === r)?.n ?? 0;
  const myModules = MODULES.filter((m) => canUseModule(m, (p) => roleCan(role, p)) && (!m.feature || enabled.has(m.feature)));
  const first = me.fullName.split(" ").slice(-2).join(" ");

  // Quick actions: the everyday jobs for this role, on this school's plan.
  const can = (p: Parameters<typeof roleCan>[1]) => roleCan(role, p);
  const quick: QuickAction[] = [
    enabled.has("finance") && can("finance.manage") ? { href: "/fees/payments/new", label: "Record a payment", hint: "Receipt at once", icon: "pay" } : null,
    enabled.has("finance") && role === "bursar" ? { href: "/fees/setup#issue", label: "Issue bills", hint: "For this term", icon: "bills" } : null,
    enabled.has("academics") && can("students.manage") ? { href: "/students/new", label: "Add a pupil", hint: "Admit a new pupil", icon: "pupil" } : null,
    enabled.has("attendance") && role !== "bursar" && can("attendance.view") ? { href: "/attendance", label: role === "teacher" ? "Take the register" : "Today's attendance", hint: role === "teacher" ? "Your classes" : "Who is absent", icon: "register" } : null,
    enabled.has("results") && role === "teacher" ? { href: "/results", label: "Enter scores", hint: "Your score sheets", icon: "scores" } : null,
    enabled.has("results") && can("results.approve") ? { href: "/results/approvals", label: "Approve results", hint: "Report cards", icon: "approve" } : null,
    enabled.has("messaging") && (can("announcements.publish") || can("announcements.class")) ? { href: "/announcements/new", label: "Send an announcement", hint: role === "teacher" ? "To your class's parents" : "To parents or staff", icon: "notice" } : null,
    enabled.has("expenses") && can("expenses.manage") ? { href: "/expenses/new", label: "Record an expense", hint: "Money going out", icon: "expense" } : null,
  ].filter((a): a is QuickAction => a !== null);

  // Charts for administrators and the bursar.
  const charts: ReactNode[] = [];
  if (data.fin && data.fin.bills) {
    const f = data.fin;
    charts.push(
      <ChartCard key="fees" title="Fees this term" href="/fees" link="Open fees" footer={`${naira(f.today)} received today · ${f.owing} bill${f.owing === 1 ? "" : "s"} still owing`}>
        <FeeRing paid={Number(f.paid)} billed={Number(f.billed)} paidLabel={naira(f.paid)} owedLabel={naira(Number(f.billed) - Number(f.paid))} />
      </ChartCard>);
  }
  if (data.weeks.length && data.att) {
    const weeks = data.weeks.map((w, i) => ({ label: `W${i + 1}`, pct: w.base ? Math.round((w.ok * 100) / w.base) : null }));
    const all = data.weeks.reduce((t, w) => ({ ok: t.ok + w.ok, base: t.base + w.base }), { ok: 0, base: 0 });
    charts.push(
      <ChartCard key="att" title="Attendance this term" href="/attendance/summary" link="Summary"
        footer={`${all.base ? Math.round((all.ok * 1000) / all.base) / 10 : 0}% present or late, week by week. Amber: below the ${data.att.flag}% flag.`}>
        <WeekBars weeks={weeks} flag={data.att.flag} />
      </ChartCard>);
  }
  if (data.byClass.length) {
    charts.push(
      <ChartCard key="classes" wide title="Pupils by class" href="/students" link="Students" footer={`${data.byClass.reduce((n, c) => n + c.n, 0)} pupils in classes this session`}>
        <ClassBars classes={data.byClass} />
      </ChartCard>);
  }

  // Calendar: term dates and holidays.
  const events: CalEvent[] = [
    ...data.holidays.map((h) => ({ from: h.starts_on, to: h.ends_on, label: h.name, kind: "holiday" as const })),
    ...data.calTerms.flatMap((t) => [
      { from: t.starts_on, to: t.starts_on, label: `${t.name} begins`, kind: "term" as const },
      { from: t.ends_on, to: t.ends_on, label: `${t.name} ends`, kind: "term" as const },
      ...(t.next_term_begins_on && !data.calTerms.some((x) => x.starts_on === t.next_term_begins_on)
        ? [{ from: t.next_term_begins_on, to: t.next_term_begins_on, label: "Next term begins", kind: "term" as const }] : []),
    ]),
  ];

  return (
    <>
      <PageHeader
        title={role === "parent" ? `Welcome, ${first}` : `Good day, ${first}`}
        intro={`${data.school.name} · ${ROLE_LABELS[role]}`}
      />
      <InstallCard />
      <PushCard publicKey={pushPublicKey()} compact />
      {sp.denied ? <Notice tone="error">You do not have access to that page. The server refused the request.</Notice> : null}
      {sp.nofeature ? <Notice tone="warn">That part of Termly is not included in your school&apos;s plan. Contact the Termly team to add it.</Notice> : null}
      {data.school.status === "trial" ? (
        <Notice tone="warn">This school is on a trial of the {data.school.plan} plan{data.school.ends ? ` until ${formatDate(data.school.ends)}` : ""}.</Notice>
      ) : null}


      {data.classListsWaiting ? (
        <Notice tone="warn">
          {data.classListsWaiting} class list{data.classListsWaiting === 1 ? "" : "s"} from teachers {data.classListsWaiting === 1 ? "is" : "are"} waiting for approval.{" "}
          <Link href="/students/import/lists" className="font-bold underline">Review</Link>
        </Notice>
      ) : null}

      {data.term ? (
        <p className="mb-4 text-sm text-muted">Current term: <b className="text-ink">{data.term.name}, {data.term.session}</b> · {formatDate(data.term.starts_on)} to {formatDate(data.term.ends_on)}{data.term.next_term_begins_on ? ` · next term begins ${formatDate(data.term.next_term_begins_on)}` : ""}</p>
      ) : enabled.has("academics") && role === "school_admin" ? (
        <Notice tone="warn">No term is current. <Link href="/academics" className="underline">Set the current term</Link>.</Notice>
      ) : null}

      <QuickActions actions={quick} />

      <div className="grid gap-x-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0">

      {role === "school_admin" ? (
        <StatRow>
          <Stat value={activeStudents} label="Active students" />
          {(["nursery", "primary", "junior_secondary", "senior_secondary"] as Level[]).map((l) => {
            const n = data.levels.find((x) => x.level === l)?.n;
            return n ? <Stat key={l} value={n} label={LEVEL_LABELS[l]} /> : null;
          })}
          {data.intake ? <Stat value={data.intake.classes} label="Classes in session" /> : null}
          {data.intake ? <Stat value={data.intake.admitted} label="New admissions" note="this term" /> : null}
          <Stat value={data.staffCount} label="Staff" />
          <Stat value={count("teacher")} label="Teacher sign-ins" />
          <Stat value={count("parent")} label="Parent sign-ins" />
          <Stat value={data.school.plan} label="Plan" note={`${enabled.size} of ${data.feats.length} features`} />
        </StatRow>
      ) : null}
      {charts.length ? <div className="mb-8 grid gap-4 md:grid-cols-2">{charts}</div> : null}

      {data.att && data.att.day && role !== "parent" ? (() => {
        const a = data.att;
        const low = a.summaries.filter((x) => { const p = attendancePercent(x); return p !== null && p < a.flag; }).length;
        return (
          <Section title={`Attendance, ${formatDate(a.day)}`} aside={<Link href="/attendance" className="text-sm text-teal underline">Open attendance</Link>}>
            <p className="text-sm">
              <b>{a.taken.length} of {a.arms.length}</b> class registers taken{role === "teacher" ? " for your classes" : ""} · <b>{a.absent}</b> absent
              · <b>{low}</b> student{low === 1 ? "" : "s"} below {a.flag}% this term
            </p>
          </Section>
        );
      })() : null}

      {role === "bursar" && enabled.has("academics") ? (
        <StatRow>
          <Stat value={activeStudents} label="Active students" />
          {(["nursery", "primary", "junior_secondary", "senior_secondary"] as Level[]).map((l) => {
            const n = data.levels.find((x) => x.level === l)?.n;
            return n ? <Stat key={l} value={n} label={LEVEL_LABELS[l]} /> : null;
          })}
        </StatRow>
      ) : null}

      {data.fin && (!data.fin.bills || data.fin.pending_adj || data.fin.pending_rev) ? (() => {
        const f = data.fin;
        return (
          <Section title={f.bills ? "Fees: waiting for a decision" : "Fees this term"} aside={<Link href="/fees" className="text-sm text-teal underline">Open fees</Link>}>
            {role === "school_admin" && (f.pending_adj || f.pending_rev) ? (
              <Notice tone="warn">Waiting for your approval: {[
                f.pending_adj ? `${f.pending_adj} discount request${f.pending_adj === 1 ? "" : "s"}` : null,
                f.pending_rev ? `${f.pending_rev} payment reversal${f.pending_rev === 1 ? "" : "s"}` : null,
              ].filter(Boolean).join(" and ")}. <Link href={f.pending_adj ? "/fees/discounts" : "/fees/payments#reversals"} className="underline">Review</Link></Notice>
            ) : null}
            {role === "bursar" && (f.pending_adj || f.pending_rev) ? (
              <Notice>Waiting for the principal: {[
                f.pending_adj ? `${f.pending_adj} discount request${f.pending_adj === 1 ? "" : "s"}` : null,
                f.pending_rev ? `${f.pending_rev} payment reversal${f.pending_rev === 1 ? "" : "s"}` : null,
              ].filter(Boolean).join(" and ")}.</Notice>
            ) : null}
            {f.bills ? null : <p className="text-sm text-muted">No bills issued for this term yet. <Link className="underline" href="/fees/setup#issue">Issue bills</Link></p>}
          </Section>
        );
      })() : null}

      {data.payments.length || data.expensesRecent.length ? (
        <div className="grid gap-x-8 lg:grid-cols-2">
          {data.payments.length ? (
            <Section title="Recent payments" aside={<Link href="/fees/payments" className="text-sm text-teal underline">All payments</Link>}>
              <ul>
                {data.payments.map((p) => (
                  <li key={p.id} className="flex justify-between gap-3 border-b border-rule py-2 text-sm">
                    <span><Link href={`/fees/payments/${p.id}`} className="font-semibold underline">{p.receipt_no}</Link> · {p.student}<br /><span className="text-muted">{formatDate(p.received_on)} · {METHOD_LABELS[p.method] ?? p.method}</span></span>
                    <b className="tabular-nums whitespace-nowrap">{naira(p.amount_kobo)}</b>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          {data.expensesRecent.length ? (
            <Section title="Recent expenses" aside={<Link href="/expenses" className="text-sm text-teal underline">All expenses</Link>}>
              <ul>
                {data.expensesRecent.map((e) => (
                  <li key={e.id} className="flex justify-between gap-3 border-b border-rule py-2 text-sm">
                    <span><Link href={`/expenses/${e.id}`} className="font-semibold underline">{e.expense_no}</Link> · {e.description}<br /><span className="text-muted">{formatDate(e.spent_on)}{e.payment_status === "unpaid" ? " · not yet paid" : ""}</span></span>
                    <b className="tabular-nums whitespace-nowrap">{naira(e.amount_kobo)}</b>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </div>
      ) : null}

      {data.promo ? (
        <Notice tone={data.promo.total && !data.promo.waiting ? "ok" : "warn"}>
          {!data.promo.total
            ? <>It is the third term of {data.promo.session}: prepare the promotion list to decide who is promoted, repeats or graduates.</>
            : data.promo.waiting
              ? <>{data.promo.session} promotion: {data.promo.waiting} of {data.promo.total} students still need a decision.</>
              : <>Every {data.promo.session} promotion decision is made. When the next session is set up, move the school to it.</>}{" "}
          <Link href="/promotion" className="underline">Open promotion</Link>
        </Notice>
      ) : null}

      {data.runs.length || data.spend ? (
        <Section title="Payroll and spending" aside={<span className="flex gap-3 text-sm">
          {enabled.has("hr_payroll") ? <Link href="/payroll" className="text-teal underline">Payroll</Link> : null}
          {data.spend ? <Link href="/expenses" className="text-teal underline">Expenses</Link> : null}</span>}>
          {data.runs.map((r) => (
            <Notice key={r.id} tone="warn">{monthLabel(r.period)} payroll ({naira(r.net_kobo)} net) is {r.status === "draft"
              ? (role === "school_admin" && r.prepared_by !== me.userId ? "waiting for your approval" : "waiting for an administrator's approval")
              : "approved and waiting to be marked paid"}. <Link href={`/payroll/runs/${r.id}`} className="underline">Open it</Link></Notice>
          ))}
          {data.spend ? (
            <p className="text-sm"><b>{naira(data.spend.spent)}</b> spent this term{data.spend.unpaid_n ? <> · <b>{naira(data.spend.unpaid)}</b> owed to suppliers on {data.spend.unpaid_n} unpaid expense{data.spend.unpaid_n === 1 ? "" : "s"}</> : null}
              {" · "}<Link href="/expenses/summary" className="text-teal underline">Income and expenditure</Link></p>
          ) : null}
        </Section>
      ) : null}

      {data.slip ? (
        <p className="mb-6 text-sm">Your latest payslip: <Link href={`/payslips/${data.slip.id}`} className="font-semibold text-teal underline">{monthLabel(data.slip.period)}, {naira(data.slip.net_kobo)} net</Link></p>
      ) : null}

      {role === "teacher" ? (
        <Section title="My classes this session">
          {data.myClasses.length === 0 ? <p className="text-muted">You have no classes assigned yet. Your school administrator assigns them.</p> : (
            <ul>
              {data.myClasses.map((c) => (
                <li key={c.arm_id} className="flex items-center justify-between gap-3 border-b border-rule py-2.5">
                  <span><b>{c.arm}</b> · {c.students} students<br /><span className="text-sm text-muted">{c.role}</span></span>
                  <span className="flex flex-none gap-2">
                    {data.att?.day && data.att.arms.some((a) => a.id === c.arm_id && a.can_take) ? (
                      data.att.taken.includes(c.arm_id)
                        ? <Link href={`/attendance/register?arm=${c.arm_id}&date=${data.att.day}`} className="btn btn-ghost btn-sm">Register taken</Link>
                        : <Link href={`/attendance/register?arm=${c.arm_id}&date=${data.att.day}`} className="btn btn-sm">Take register</Link>
                    ) : null}
                    <Link href={`/students?arm=${c.arm_id}`} className="btn btn-ghost btn-sm">Students</Link>
                    {c.role.includes("Class teacher") ? <Link href="/students/import" className="btn btn-ghost btn-sm">Send class list</Link> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}

      {role !== "parent" && enabled.has("results") && (data.resultQueue.length || data.sheetQueue?.to_review || data.sheetQueue?.returned || data.sheetQueue?.to_submit) ? (
        <Section title="Results this term" aside={<Link href="/results" className="text-sm text-teal underline">Open results</Link>}>
          {role === "school_admin" && data.resultQueue.some((q) => q.status === "submitted") ? (
            <Notice tone="warn">{data.resultQueue.find((q) => q.status === "submitted")!.n} class(es) waiting for your approval. <Link href="/results/approvals" className="underline">Review</Link></Notice>
          ) : null}
          {data.sheetQueue?.to_submit ? <Notice tone="warn">{data.sheetQueue.to_submit} of your subject score sheet(s) still to fill in and submit. <Link href="/results" className="underline">Enter scores</Link></Notice> : null}
          {data.sheetQueue?.to_review ? <Notice tone="warn">{data.sheetQueue.to_review} subject score sheet(s) waiting for your review as class teacher.</Notice> : null}
          {data.sheetQueue?.returned ? <Notice tone="error">{data.sheetQueue.returned} of your score sheet(s) were returned for correction.</Notice> : null}
          {data.resultQueue.length ? (
            <p className="text-sm text-muted">{["in_progress", "submitted", "approved", "published"].map((k) => {
              const q = data.resultQueue.find((x) => x.status === k);
              return q ? `${q.n} ${BATCH_STATUS[k].label.toLowerCase()}` : null;
            }).filter(Boolean).join(" · ")}</p>
          ) : null}
        </Section>
      ) : null}

      {role === "parent" && enabled.has("academics") ? (
        <Section title="My children" aside={<span id="children" />}>
          {data.children.length === 0 ? <p className="text-muted">No children are linked to your account at this school yet. Please contact the school.</p> : (
            <ul>
              {data.children.map((c) => (
                <li key={c.id} className="border-b border-rule py-2.5">
                  {enabled.has("parent_portal")
                    ? <Link href={`/children/${c.id}`} className="font-bold underline">{studentName(c)}</Link>
                    : <b>{studentName(c)}</b>} · {c.arm ?? "not in a class"}<br /><span className="text-sm text-muted">{c.admission_no}</span>
                  {(() => {
                    const a = data.att?.summaries.find((x) => x.student_id === c.id);
                    if (!data.att || !a) return null;
                    return (
                      <p className="mt-1 text-sm">
                        Attendance this term: <Percent value={attendancePercent(a)} flag={data.att.flag} /> · {a.days} days, {a.absent} absent, {a.late} late{a.excused ? `, ${a.excused} excused` : ""}
                      </p>
                    );
                  })()}
                  {(() => {
                    const b = data.balances.find((x) => x.student_id === c.id);
                    if (!b) return null;
                    const owed = Number(b.billed) - Number(b.paid);
                    return (
                      <p className="mt-1 text-sm">
                        School fees: {owed > 0 ? <><b>{naira(owed)}</b> to pay</> : "fully paid"}
                        {b.latest ? <> · <Link href={`/fees/invoices/${b.latest}`} className="text-teal underline">Latest bill</Link></> : null}
                        {" · "}<Link href={`/fees/accounts/${c.id}`} className="text-teal underline">Statement</Link>
                      </p>
                    );
                  })()}
                  {data.cards.filter((r) => r.student_id === c.id).length ? (
                    <p className="mt-1 flex flex-wrap gap-x-3 text-sm">Report cards:
                      {data.cards.filter((r) => r.student_id === c.id).map((r) => (
                        <Link key={r.id} href={`/results/report/${r.id}`} className="text-teal underline">{r.term} ({r.label}{r.average ? `, average ${Number(r.average).toFixed(1)}` : ""}{r.position && r.class_size ? `, ${ordinal(Number(r.position))} of ${r.class_size}` : ""})</Link>
                      ))}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-sm text-muted">Report cards appear here once the school publishes them. Fees show what is still to pay on the bills issued so far.</p>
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

      </div>
      </div>

      <aside className="min-w-0">
        {enabled.has("academics") || data.holidays.length ? <TermCalendar month={month} today={today} events={events} baseHref="/dashboard" /> : null}
        {data.notices.length ? (
        <Section title="Announcements" aside={<Link href="/announcements" className="text-sm font-semibold text-teal underline">All</Link>}>
          <ul>
            {data.notices.map((n) => (
              <li key={n.id} className="border-b border-rule py-2.5">
                <Link href={`/announcements/${n.id}`} className="font-bold underline">{n.title}</Link>
                <br /><span className="text-sm text-muted">{n.published_by_name} · {formatDateTime(n.published_at)}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
        {data.recent.length ? (
          <Section title="Recent activity" aside={<Link href="/activity" className="text-sm font-semibold text-teal underline">All</Link>}>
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
      </aside>
      </div>
    </>
  );
}
