import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { rows, type Tx } from "@/lib/db";
import { attendancePercent, studentSummaries } from "@/lib/attendance";
import { accountFor, statement } from "@/lib/finance";
import { incomeAndExpenditure } from "@/lib/expenses";
import { METHOD_LABELS } from "@/lib/money";
import { formatPhone } from "@/lib/identifiers";
import { OUTCOMES } from "@/lib/promotion";
import { ROLE_LABELS, type SchoolRole } from "@/lib/permissions";
import { EMPLOYMENT_TYPES, ENROLLMENT_STATUS_LABELS, LEVEL_LABELS, STAFF_STATUS_LABELS, STUDENT_STATUS_LABELS, type Level } from "@/lib/school";
import { fmtDate, type Cell, type Filters, type ReportDef, type ReportTable } from "./engine";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const NAME = sql.raw(`s.last_name || ' ' || s.first_name || coalesce(' ' || nullif(s.middle_name, ''), '')`);
const termWords = (f: Filters) => (f.term ? `${f.term.name}, ${f.term.session}` : "All terms");
const rangeWords = (f: Filters) => `${fmtDate(f.from)} to ${fmtDate(f.to)}`;
const words = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");
const sum = (rs: Cell[][], i: number) => rs.reduce((n, r) => n + Number(r[i] ?? 0), 0);
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part * 1000) / whole) / 10 : null);
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const armId = (f: Filters) => f.arm?.id ?? null;
const cap = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

type Raw = Record<string, Cell>;
async function table(tx: Tx, q: SQL) {
  return rows<Raw>(tx, q);
}

/** Published report cards of a term (latest version, not withdrawn), as the parents received them. */
const publishedCards = (termId: number, arm: number | null) => sql`
  select rc.id, rc.student_id, b.class_arm_id, c.name || ' ' || a.name as arm, c.sort_order, a.name as arm_name, v.snapshot
  from report_cards rc
  join class_result_batches b on b.id = rc.batch_id
  join report_card_versions v on v.report_card_id = rc.id and v.version = rc.latest_version
  join class_arms a on a.id = b.class_arm_id join classes c on c.id = a.class_id
  where rc.term_id = ${termId} and not rc.withdrawn and (${arm}::bigint is null or b.class_arm_id = ${arm}::bigint)`;

const RESULTS_NOTE = "Only published results are included: the report cards exactly as parents received them.";

// ---------------------------------------------------------------------------
// Academic
// ---------------------------------------------------------------------------
const classList: ReportDef = {
  slug: "class-list", group: "academic", title: "Student class lists",
  blurb: "Students in each class arm for a session, with gender, date of birth and enrolment status.",
  permission: "reports.academic", features: ["academics"], filters: ["session", "arm"],
  async run(tx, f) {
    const r = await table(tx, sql`
      select c.name || ' ' || a.name as arm, s.admission_no, ${NAME} as name, s.gender, s.date_of_birth, e.status, e.starts_on
      from enrollments e join students s on s.id = e.student_id
      join class_arms a on a.id = e.class_arm_id join classes c on c.id = a.class_id
      where e.session_id = ${f.session?.id ?? 0} and e.status <> 'moved' and (${armId(f)}::bigint is null or e.class_arm_id = ${armId(f)}::bigint)
      order by c.sort_order, a.name, s.last_name, s.first_name`);
    const boys = r.filter((x) => x.gender === "male").length;
    return {
      subtitle: words(f.session?.name, f.arm?.label ?? "All classes"),
      columns: [{ label: "Class" }, { label: "Admission no." }, { label: "Name" }, { label: "Gender" }, { label: "Date of birth", kind: "date" },
        { label: "Enrolment" }, { label: "In class from", kind: "date" }],
      rows: r.map((x) => [x.arm, x.admission_no, x.name, cap(x.gender as string), x.date_of_birth, ENROLLMENT_STATUS_LABELS[x.status as string] ?? x.status, x.starts_on]),
      notes: [`${plural(r.length, "student")}: ${boys} boys, ${r.length - boys} girls.`],
    };
  },
};

const attendance: ReportDef = {
  slug: "attendance", group: "academic", title: "Student attendance",
  blurb: "Days present, late, absent and excused per student for a term or any date range, with the attendance percentage.",
  permission: "reports.academic", features: ["academics", "attendance"], filters: ["dates", "arm"],
  async run(tx, f) {
    const r = await studentSummaries(tx, f.from, f.to, armId(f));
    const out = r.map((s) => [s.arm, s.admission_no, `${s.last_name} ${s.first_name}${s.middle_name ? " " + s.middle_name : ""}`,
      s.days, s.present, s.late, s.absent, s.excused, attendancePercent(s)] as Cell[]);
    const t = { days: sum(out, 3), present: sum(out, 4), late: sum(out, 5), absent: sum(out, 6), excused: sum(out, 7) };
    return {
      subtitle: words(rangeWords(f), f.arm?.label ?? "All classes"),
      columns: [{ label: "Class" }, { label: "Admission no." }, { label: "Name" }, { label: "Days marked", kind: "int" }, { label: "Present", kind: "int" },
        { label: "Late", kind: "int" }, { label: "Absent", kind: "int" }, { label: "Excused", kind: "int" }, { label: "Attendance", kind: "pct" }],
      rows: out,
      totals: out.length ? ["Total", "", plural(out.length, "student"), t.days, t.present, t.late, t.absent, t.excused, attendancePercent(t)] : undefined,
      notes: ["Attendance = (present + late) ÷ (days marked − excused)."],
    };
  },
};

const subjectPerformance: ReportDef = {
  slug: "subject-performance", group: "academic", title: "Subject performance",
  blurb: "For each class and subject: students, average, highest and lowest scores, and how many scored 40 or more.",
  permission: "reports.academic", features: ["academics", "results"], filters: ["term", "arm"],
  async run(tx, f) {
    const r = await table(tx, sql`
      with k as (${publishedCards(f.term?.id ?? 0, armId(f))})
      select k.arm, s ->> 'subject' as subject, count(*)::int as n, round(avg((s ->> 'total')::numeric), 1) as avg,
             max((s ->> 'total')::numeric) as hi, min((s ->> 'total')::numeric) as lo,
             count(*) filter (where (s ->> 'total')::numeric >= 40)::int as passed
      from k cross join lateral jsonb_array_elements(k.snapshot -> 'subjects') s
      where s ->> 'total' is not null
      group by k.arm, k.sort_order, k.arm_name, s ->> 'subject'
      order by k.sort_order, k.arm_name, 2`);
    return {
      subtitle: words(termWords(f), f.arm?.label ?? "All classes"),
      columns: [{ label: "Class" }, { label: "Subject" }, { label: "Students", kind: "int" }, { label: "Average", kind: "num" }, { label: "Highest", kind: "num" },
        { label: "Lowest", kind: "num" }, { label: "Scored 40+", kind: "int" }, { label: "Scored 40+", kind: "pct" }],
      rows: r.map((x) => [x.arm, x.subject, x.n, x.avg, x.hi, x.lo, x.passed, pct(Number(x.passed), Number(x.n))]),
      notes: [RESULTS_NOTE],
    };
  },
};

const classPerformance: ReportDef = {
  slug: "class-performance", group: "academic", title: "Class performance",
  blurb: "Each class arm's average, best and lowest student averages, and its top student for a term.",
  permission: "reports.academic", features: ["academics", "results"], filters: ["term"],
  async run(tx, f) {
    const r = await table(tx, sql`
      with k as (${publishedCards(f.term?.id ?? 0, null)}),
      a as (select k.*, (k.snapshot -> 'summary' ->> 'average')::numeric as avg from k)
      select arm, count(*)::int as n, round(avg(avg), 1) as mean, max(avg) as hi, min(avg) as lo,
             count(*) filter (where avg >= 40)::int as passed,
             (array_agg(snapshot -> 'student' ->> 'name' order by avg desc nulls last))[1] as top
      from a group by arm, sort_order, arm_name order by sort_order, arm_name`);
    const out = r.map((x) => [x.arm, x.n, x.mean, x.hi, x.lo, x.passed, pct(Number(x.passed), Number(x.n)), x.top] as Cell[]);
    const n = sum(out, 1);
    return {
      subtitle: termWords(f),
      columns: [{ label: "Class" }, { label: "Students", kind: "int" }, { label: "Class average", kind: "num" }, { label: "Best average", kind: "num" },
        { label: "Lowest average", kind: "num" }, { label: "Averaging 40+", kind: "int" }, { label: "Averaging 40+", kind: "pct" }, { label: "Top student" }],
      rows: out,
      totals: out.length ? ["All published classes", n, n ? Math.round((out.reduce((t, x) => t + Number(x[2]) * Number(x[1]), 0) / n) * 10) / 10 : null,
        null, null, sum(out, 5), pct(sum(out, 5), n), ""] : undefined,
      notes: [RESULTS_NOTE],
    };
  },
};

type Snap = {
  student: { id: number; name: string; admission_no: string };
  subjects: { code: string; subject: string; total: number | null }[];
  summary: { total: number | null; average: number | null; position: number | null; class_size: number | null; grade?: string };
};

const broadsheet: ReportDef = {
  slug: "termly-results", group: "academic", title: "Termly results (broadsheet)",
  blurb: "A class's published results for a term: every student's subject totals, overall total, average and position.",
  permission: "reports.academic", features: ["academics", "results"], filters: ["term", "arm"], required: ["arm"],
  async run(tx, f) {
    const cards = await rows<{ snapshot: Snap }>(tx, sql`
      with k as (${publishedCards(f.term?.id ?? 0, armId(f))}) select snapshot from k
      order by (snapshot -> 'summary' ->> 'position')::int nulls last, snapshot -> 'student' ->> 'name'`);
    const codes: { code: string; subject: string }[] = [];
    for (const c of cards) for (const s of c.snapshot.subjects) if (!codes.some((x) => x.code === s.code)) codes.push({ code: s.code, subject: s.subject });
    const out = cards.map(({ snapshot: s }) => [
      s.student.admission_no, s.student.name,
      ...codes.map((c) => s.subjects.find((x) => x.code === c.code)?.total ?? null),
      s.summary.total, s.summary.average, s.summary.position,
    ] as Cell[]);
    const avgOf = (i: number) => {
      const v = out.map((r) => r[i]).filter((x) => x !== null).map(Number);
      return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
    };
    return {
      subtitle: words(termWords(f), f.arm?.label),
      columns: [{ label: "Admission no." }, { label: "Name" }, ...codes.map((c) => ({ label: c.code, kind: "num" as const })),
        { label: "Total", kind: "num" }, { label: "Average", kind: "num" }, { label: "Position", kind: "int" }],
      rows: out,
      totals: out.length ? ["", "Class average", ...codes.map((_, i) => avgOf(i + 2)), avgOf(codes.length + 2), avgOf(codes.length + 3), null] : undefined,
      notes: [RESULTS_NOTE, ...(codes.length ? [`Subjects: ${codes.map((c) => `${c.code} ${c.subject}`).join(", ")}.`] : [])],
    };
  },
};

const history: ReportDef = {
  slug: "academic-history", group: "academic", title: "Student academic history",
  blurb: "One student's classes by session and every published term result, with average and position.",
  permission: "reports.academic", features: ["academics", "results"], filters: ["student"], required: ["student"],
  async run(tx, f) {
    const sid = f.student?.id ?? 0;
    const r = await table(tx, sql`
      select se.name as session, t.name as term, v.snapshot -> 'class' ->> 'name' as arm,
             (v.snapshot -> 'summary' ->> 'subjects_taken')::int as subjects, (v.snapshot -> 'summary' ->> 'total')::numeric as total,
             (v.snapshot -> 'summary' ->> 'average')::numeric as avg,
             (v.snapshot -> 'summary' ->> 'position') || ' of ' || (v.snapshot -> 'summary' ->> 'class_size') as position,
             v.version, v.published_at
      from report_cards rc join terms t on t.id = rc.term_id join academic_sessions se on se.id = t.session_id
      join report_card_versions v on v.report_card_id = rc.id and v.version = rc.latest_version
      where rc.student_id = ${sid} and not rc.withdrawn order by t.starts_on`);
    const enr = await table(tx, sql`
      select se.name as session, c.name || ' ' || a.name as arm, e.status, e.note
      from enrollments e join academic_sessions se on se.id = e.session_id
      join class_arms a on a.id = e.class_arm_id join classes c on c.id = a.class_id
      where e.student_id = ${sid} order by e.starts_on, e.id`);
    return {
      subtitle: f.student?.name ?? "",
      columns: [{ label: "Session" }, { label: "Term" }, { label: "Class" }, { label: "Subjects", kind: "int" }, { label: "Total", kind: "num" },
        { label: "Average", kind: "num" }, { label: "Position" }, { label: "Published", kind: "date" }],
      rows: r.map((x) => [x.session, x.term, x.arm, x.subjects, x.total, x.avg, x.position, x.published_at]),
      notes: [
        ...enr.map((e) => `${e.session}: ${e.arm} (${(ENROLLMENT_STATUS_LABELS[e.status as string] ?? e.status as string).toLowerCase()}${e.note ? ` – ${e.note}` : ""}).`),
        RESULTS_NOTE,
      ],
    };
  },
};

const promotion: ReportDef = {
  slug: "promotion", group: "academic", title: "Promotion and graduation",
  blurb: "End-of-session decisions: who was promoted, repeats or graduated, with the suggestion, any note and who decided.",
  permission: "reports.academic", features: ["academics"], filters: ["session"],
  async run(tx, f) {
    const r = await table(tx, sql`
      select d.from_label, s.admission_no, ${NAME} as name, d.average, d.suggested, d.decision, d.to_label, d.note, d.decided_by_name,
             d.rollover_id is not null as applied
      from promotion_decisions d join students s on s.id = d.student_id
      join class_arms a on a.id = d.from_class_arm_id join classes c on c.id = a.class_id
      where d.session_id = ${f.session?.id ?? 0}
      order by c.sort_order, a.name, s.last_name, s.first_name`);
    const count = (k: string) => r.filter((x) => x.decision === k).length;
    const label = (k: Cell) => (k ? OUTCOMES[k as string]?.label ?? String(k) : "");
    return {
      subtitle: f.session?.name ?? "",
      columns: [{ label: "Class" }, { label: "Admission no." }, { label: "Name" }, { label: "Session average", kind: "num" }, { label: "Suggested" },
        { label: "Decision" }, { label: "Next class" }, { label: "Note" }, { label: "Decided by" }, { label: "Applied" }],
      rows: r.map((x) => [x.from_label, x.admission_no, x.name, x.average, label(x.suggested), label(x.decision) || "Not decided",
        x.decision === "graduate" ? "Graduated" : x.to_label, x.note, x.decided_by_name, x.applied ? "Yes" : "No"]),
      notes: [`${count("promote")} promoted, ${count("repeat")} repeating, ${count("graduate")} graduating, ${r.filter((x) => !x.decision).length} not decided.`,
        "Applied = the school has moved to the next session with this decision; applied decisions can no longer change."],
    };
  },
};

// ---------------------------------------------------------------------------
// Financial
// ---------------------------------------------------------------------------
/** Issued bills of a term with a class sort key (the bill keeps its class label as text). */
const termBills = (termId: number | null) => sql`
  select i.*, (select min(c.sort_order) from classes c where i.class_label like c.name || ' %') as so
  from invoices i where i.status = 'issued' and (${termId}::bigint is null or i.term_id = ${termId}::bigint)`;

const feesBilled: ReportDef = {
  slug: "fees-billed", group: "financial", title: "Fees billed by term",
  blurb: "Bills issued for a term by class: fees, discounts, other charges and the total billed.",
  permission: "reports.financial", features: ["finance"], filters: ["term"],
  async run(tx, f) {
    const r = await table(tx, sql`
      with b as (${termBills(f.term?.id ?? 0)})
      select b.class_label, count(*)::int as bills, count(distinct b.student_id)::int as students,
             coalesce(sum(l.fees), 0)::bigint as fees, coalesce(sum(l.disc), 0)::bigint as disc, coalesce(sum(l.other), 0)::bigint as other,
             sum(b.total_kobo)::bigint as total
      from b left join lateral (
        select sum(amount_kobo) filter (where kind = 'fee') as fees, sum(amount_kobo) filter (where kind = 'discount') as disc,
               sum(amount_kobo) filter (where kind not in ('fee', 'discount')) as other
        from invoice_lines where invoice_id = b.id) l on true
      group by b.class_label order by min(b.so), b.class_label`);
    const out = r.map((x) => [x.class_label || "No class", x.bills, x.students, x.fees, x.disc, x.other, x.total] as Cell[]);
    return {
      subtitle: termWords(f),
      columns: [{ label: "Class" }, { label: "Bills", kind: "int" }, { label: "Students", kind: "int" }, { label: "Fees", kind: "money" },
        { label: "Discounts", kind: "money" }, { label: "Other charges", kind: "money" }, { label: "Total billed", kind: "money" }],
      rows: out,
      totals: out.length ? ["Total", sum(out, 1), sum(out, 2), sum(out, 3), sum(out, 4), sum(out, 5), sum(out, 6)] : undefined,
      notes: ["Issued bills only; cancelled bills are left out."],
    };
  },
};

const feesCollected: ReportDef = {
  slug: "fees-collected", group: "financial", title: "Fees collected by term",
  blurb: "Collection performance by class for a term's bills: billed, collected, outstanding and the share collected.",
  permission: "reports.financial", features: ["finance"], filters: ["term"],
  async run(tx, f) {
    const r = await table(tx, sql`
      with b as (${termBills(f.term?.id ?? 0)})
      select class_label, count(*)::int as bills, sum(total_kobo)::bigint as billed, sum(paid_kobo)::bigint as paid,
             sum(total_kobo - paid_kobo)::bigint as owing,
             count(*) filter (where paid_kobo >= total_kobo)::int as settled,
             count(*) filter (where paid_kobo > 0 and paid_kobo < total_kobo)::int as part,
             count(*) filter (where paid_kobo = 0 and total_kobo > 0)::int as unpaid
      from b group by class_label order by min(so), class_label`);
    const out = r.map((x) => [x.class_label || "No class", x.bills, x.billed, x.paid, x.owing, pct(Number(x.paid), Number(x.billed)),
      x.settled, x.part, x.unpaid] as Cell[]);
    const received = f.term ? await table(tx, sql`
      select method, sum(amount_kobo)::bigint as amount from payments
      where status = 'valid' and received_on between ${f.term.starts_on}::date and ${f.term.ends_on}::date group by method order by 2 desc`) : [];
    const recTotal = received.reduce((n, x) => n + Number(x.amount), 0);
    return {
      subtitle: termWords(f),
      columns: [{ label: "Class" }, { label: "Bills", kind: "int" }, { label: "Billed", kind: "money" }, { label: "Collected", kind: "money" },
        { label: "Outstanding", kind: "money" }, { label: "Collected", kind: "pct" }, { label: "Fully paid", kind: "int" },
        { label: "Part paid", kind: "int" }, { label: "Unpaid", kind: "int" }],
      rows: out,
      totals: out.length ? ["Total", sum(out, 1), sum(out, 2), sum(out, 3), sum(out, 4), pct(sum(out, 3), sum(out, 2)), sum(out, 6), sum(out, 7), sum(out, 8)] : undefined,
      notes: [
        "Collected = payments applied to this term's bills, whenever they were received.",
        ...(f.term ? [`Money received between ${fmtDate(f.term.starts_on)} and ${fmtDate(f.term.ends_on)}, for any bill: ₦${(recTotal / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`
          + (received.length ? ` (${received.map((x) => `${METHOD_LABELS[x.method as string] ?? x.method} ₦${(Number(x.amount) / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`).join(", ")}).` : ".")] : []),
      ],
    };
  },
};

const outstanding: ReportDef = {
  slug: "outstanding", group: "financial", title: "Outstanding fees (debtors)",
  blurb: "Students with unpaid balances, largest first, for one term or all terms, optionally for one class.",
  permission: "reports.financial", features: ["finance"], filters: ["term", "arm"], anyTerm: true,
  async run(tx, f) {
    const label = f.arm?.label ?? null;
    const r = await table(tx, sql`
      with b as (${termBills(f.term?.id ?? null)})
      select s.admission_no, ${NAME} as name, string_agg(distinct b.class_label, ', ') as classes,
             min(pg.name) as parent, min(pg.phone) as phone, count(*)::int as bills,
             sum(b.total_kobo)::bigint as billed, sum(b.paid_kobo)::bigint as paid, sum(b.total_kobo - b.paid_kobo)::bigint as owing, min(b.due_on) as due
      from b join students s on s.id = b.student_id
      left join lateral (
        -- The parent to call: the main contact first, then anyone with a phone number.
        select coalesce(g.title || ' ', '') || g.full_name as name, g.phone
        from student_guardians sg join guardians g on g.id = sg.guardian_id
        where sg.student_id = s.id
        order by sg.is_primary desc, g.phone is null, g.id limit 1) pg on true
      where b.paid_kobo < b.total_kobo and (${label}::text is null or b.class_label = ${label}::text)
      group by s.id order by 9 desc, s.last_name, s.first_name`);
    const out = r.map((x) => [x.admission_no, x.name, x.classes, x.parent, formatPhone(x.phone as string | null), x.bills, x.billed, x.paid, x.owing, x.due] as Cell[]);
    return {
      subtitle: words(termWords(f), f.arm?.label ?? "All classes"),
      columns: [{ label: "Admission no." }, { label: "Name" }, { label: "Class" }, { label: "Parent / guardian" }, { label: "Phone", nowrap: true },
        { label: "Bills owing", kind: "int" }, { label: "Billed", kind: "money" }, { label: "Paid", kind: "money" }, { label: "Outstanding", kind: "money" },
        { label: "Earliest due", kind: "date" }],
      rows: out,
      totals: out.length ? ["", plural(out.length, "student"), "", "", "", sum(out, 5), sum(out, 6), sum(out, 7), sum(out, 8), null] : undefined,
      notes: ["Class is the class printed on the bill. The parent shown is the main contact. Credit held on a family account is not deducted here; see the student's statement."],
    };
  },
};

const paymentHistory: ReportDef = {
  slug: "payment-history", group: "financial", title: "Payment history",
  blurb: "Every payment received in a date range, with receipt, payer, method and who recorded it; reversed payments included.",
  permission: "reports.financial", features: ["finance"], filters: ["dates", "status"], statusLabel: "Payments",
  statuses: [{ value: "all", label: "All payments" }, { value: "valid", label: "Valid only" }, { value: "reversed", label: "Reversed only" }],
  async run(tx, f) {
    const st = f.status === "all" ? null : f.status;
    const r = await table(tx, sql`
      select p.received_on, p.receipt_no, ${NAME} as name, s.admission_no, p.payer_name, p.method, p.reference, p.amount_kobo, p.status, p.recorded_by_name
      from payments p join students s on s.id = p.student_id
      where p.received_on between ${f.from}::date and ${f.to}::date and (${st}::text is null or p.status = ${st}::text)
      order by p.received_on, p.id`);
    const valid = r.filter((x) => x.status === "valid");
    const reversed = r.length - valid.length;
    return {
      subtitle: words(rangeWords(f), f.status !== "all" && (f.status === "valid" ? "Valid payments" : "Reversed payments")),
      columns: [{ label: "Date", kind: "date" }, { label: "Receipt" }, { label: "Student" }, { label: "Admission no." }, { label: "Paid by" },
        { label: "Method" }, { label: "Reference" }, { label: "Amount", kind: "money" }, { label: "Status" }, { label: "Recorded by" }],
      rows: r.map((x) => [x.received_on, x.receipt_no, x.name, x.admission_no, x.payer_name, METHOD_LABELS[x.method as string] ?? x.method, x.reference,
        x.amount_kobo, cap(x.status as string), x.recorded_by_name]),
      totals: valid.length ? ["", "", `Valid: ${plural(valid.length, "payment")}`, "", "", "", "", valid.reduce((n, x) => n + Number(x.amount_kobo), 0), "", ""] : undefined,
      notes: reversed ? [`${plural(reversed, "reversed payment")} listed but not counted in the total.`] : [],
    };
  },
};

const statementReport: ReportDef = {
  slug: "statement", group: "financial", title: "Student account statement",
  blurb: "Bills, payments and reversals on a student's family account with a running balance.",
  permission: "reports.financial", features: ["finance"], filters: ["student"], required: ["student"],
  async run(tx, f) {
    const a = f.student ? await accountFor(tx, f.student.id) : null;
    const lines = a && f.student ? await statement(tx, f.student.id) : [];
    const bal = lines.at(-1)?.balance ?? 0;
    return {
      subtitle: a ? `${a.name}${a.students.length > 1 ? ` (${a.students.map((s) => s.name).join(", ")})` : ""}` : f.student?.name ?? "",
      columns: [{ label: "Date", kind: "date" }, { label: "Reference" }, { label: "Description" }, { label: "Billed", kind: "money" },
        { label: "Paid", kind: "money" }, { label: "Balance", kind: "money" }],
      rows: lines.map((l) => [l.date, l.ref, l.description, l.debit || null, l.credit || null, l.balance]),
      totals: lines.length ? ["", "", "Totals", sum(lines.map((l) => [l.debit]), 0), sum(lines.map((l) => [l.credit]), 0), bal] : undefined,
      notes: [bal > 0 ? "A positive balance is owed to the school." : bal < 0 ? "A negative balance is credit in the family's favour." : "The account is settled."],
    };
  },
};

const incomeExpenditure: ReportDef = {
  slug: "income-expenditure", group: "financial", title: "Income and expenditure",
  blurb: "Fee payments received against school expenses for a period, by payment method and expense category, with the surplus or deficit.",
  permission: "reports.financial", features: ["expenses"], filters: ["dates"],
  async run(tx, f, ctx) {
    const withIncome = ctx.features.has("finance");
    const d = await incomeAndExpenditure(tx, f.from, f.to, withIncome);
    const inc = d.income.reduce((n, x) => n + Number(x.amount), 0);
    const out = d.spend.reduce((n, x) => n + Number(x.amount), 0);
    const r: Cell[][] = [
      ...d.income.map((x) => ["Income", `Fees received: ${METHOD_LABELS[x.method] ?? x.method}`, x.items, x.amount]),
      ...(withIncome ? [["Income", "Total income", d.income.reduce((n, x) => n + x.items, 0), inc] as Cell[]] : []),
      ...d.spend.map((x) => ["Expenditure", x.category, x.items, x.amount]),
      ["Expenditure", "Total expenditure", d.spend.reduce((n, x) => n + x.items, 0), out],
    ];
    const unpaid = d.spend.reduce((n, x) => n + Number(x.unpaid), 0);
    return {
      subtitle: rangeWords(f),
      columns: [{ label: "Section" }, { label: "Item" }, { label: "Entries", kind: "int" }, { label: "Amount", kind: "money" }],
      rows: r,
      totals: withIncome ? ["", inc >= out ? "Surplus" : "Deficit", null, inc - out] : undefined,
      notes: [
        ...(withIncome ? ["Income is fee payments received (reversed payments excluded)."] : ["Fees are not on this school's plan, so only expenditure is shown."]),
        "Expenditure is valid (not voided) expenses by the date spent, including salaries posted from payroll.",
        ...(unpaid ? [`₦${(unpaid / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })} of the expenditure is still owed to suppliers.`] : []),
        ...d.months.map((m) => `${new Intl.DateTimeFormat("en-NG", { month: "long", year: "numeric" }).format(new Date(m.month + "T12:00:00"))}: `
          + (withIncome ? `income ₦${(Number(m.income) / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}, ` : "")
          + `spent ₦${(Number(m.spent) / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}.`),
      ],
    };
  },
};

const salaries: ReportDef = {
  slug: "salaries", group: "financial", title: "Staff salaries",
  blurb: "Approved and paid payslips for the months in a date range: gross pay, deductions and net pay per staff member.",
  permission: "reports.financial", features: ["hr_payroll"], filters: ["dates"],
  async run(tx, f) {
    const r = await table(tx, sql`
      select p.period, r.run_no, p.staff_no, p.staff_name, p.position, p.department, p.gross_kobo, p.deductions_kobo, p.net_kobo, r.status
      from payslips p join payroll_runs r on r.id = p.run_id
      where r.status in ('approved', 'paid') and p.period between date_trunc('month', ${f.from}::date)::date and ${f.to}::date
      order by p.period, p.staff_name`);
    const out = r.map((x) => [new Intl.DateTimeFormat("en-NG", { month: "short", year: "numeric" }).format(new Date(String(x.period) + "T12:00:00")),
      x.run_no, x.staff_no, x.staff_name, x.position, x.department, x.gross_kobo, x.deductions_kobo, x.net_kobo, cap(x.status as string)] as Cell[]);
    const months = new Set(r.map((x) => x.period)).size;
    return {
      subtitle: rangeWords(f),
      columns: [{ label: "Month" }, { label: "Payroll" }, { label: "Staff no." }, { label: "Name" }, { label: "Position" }, { label: "Department" },
        { label: "Gross", kind: "money" }, { label: "Deductions", kind: "money" }, { label: "Net pay", kind: "money" }, { label: "Payroll status" }],
      rows: out,
      totals: out.length ? ["Total", "", "", plural(months, "month"), "", "", sum(out, 6), sum(out, 7), sum(out, 8), ""] : undefined,
      notes: ["Draft and cancelled payroll runs are left out."],
    };
  },
};

// ---------------------------------------------------------------------------
// Administrative
// ---------------------------------------------------------------------------
const enrolment: ReportDef = {
  slug: "enrolment", group: "administrative", title: "Student enrolment statistics",
  blurb: "Boys, girls and totals in each class arm for a session, against capacity, with students who left during the session.",
  permission: "reports.admin", features: ["academics"], filters: ["session"],
  async run(tx, f) {
    const sid = f.session?.id ?? 0;
    const r = await table(tx, sql`
      select c.name || ' ' || a.name as arm, c.level, a.capacity,
             count(e.id) filter (where e.status in ('active', 'completed') and s.gender = 'male')::int as boys,
             count(e.id) filter (where e.status in ('active', 'completed') and s.gender = 'female')::int as girls,
             count(e.id) filter (where e.status = 'left')::int as left_n
      from class_arms a join classes c on c.id = a.class_id
      left join enrollments e on e.class_arm_id = a.id and e.session_id = ${sid}
      left join students s on s.id = e.student_id
      where (a.status = 'active' and c.status = 'active') or e.id is not null
      group by a.id, c.name, a.name, c.level, c.sort_order, a.capacity order by c.sort_order, a.name`);
    const out = r.map((x) => {
      const n = Number(x.boys) + Number(x.girls);
      return [x.arm, LEVEL_LABELS[x.level as Level] ?? x.level, x.boys, x.girls, n, x.capacity, x.capacity == null ? null : Number(x.capacity) - n, x.left_n] as Cell[];
    });
    return {
      subtitle: f.session?.name ?? "",
      columns: [{ label: "Class" }, { label: "Level" }, { label: "Boys", kind: "int" }, { label: "Girls", kind: "int" }, { label: "Total", kind: "int" },
        { label: "Capacity", kind: "int" }, { label: "Places free", kind: "int" }, { label: "Left during session", kind: "int" }],
      rows: out,
      totals: out.length ? ["Total", "", sum(out, 2), sum(out, 3), sum(out, 4), null, null, sum(out, 7)] : undefined,
      notes: Object.entries(LEVEL_LABELS).map(([k, label]) => {
        const n = r.filter((x) => x.level === k).reduce((t, x) => t + Number(x.boys) + Number(x.girls), 0);
        return n ? `${label}: ${plural(n, "student")}.` : null;
      }).filter((x): x is string => !!x),
    };
  },
};

const lastClass = sql.raw(`(select c.name || ' ' || a.name from enrollments e join class_arms a on a.id = e.class_arm_id join classes c on c.id = a.class_id
  where e.student_id = s.id order by e.starts_on desc, e.id desc limit 1)`);

const admissions: ReportDef = {
  slug: "admissions", group: "administrative", title: "New admissions",
  blurb: "Students admitted in a date range, with their class and family.",
  permission: "reports.admin", features: ["academics"], filters: ["dates"],
  async run(tx, f) {
    const r = await table(tx, sql`
      select s.admitted_on, s.admission_no, ${NAME} as name, s.gender, s.date_of_birth, ${lastClass} as arm, f.name as family, s.status
      from students s left join families f on f.id = s.family_id
      where s.admitted_on between ${f.from}::date and ${f.to}::date order by s.admitted_on, s.admission_no`);
    const boys = r.filter((x) => x.gender === "male").length;
    return {
      subtitle: rangeWords(f),
      columns: [{ label: "Admitted", kind: "date" }, { label: "Admission no." }, { label: "Name" }, { label: "Gender" }, { label: "Date of birth", kind: "date" },
        { label: "Class" }, { label: "Family" }, { label: "Status" }],
      rows: r.map((x) => [x.admitted_on, x.admission_no, x.name, cap(x.gender as string), x.date_of_birth, x.arm, x.family, STUDENT_STATUS_LABELS[x.status as string] ?? x.status]),
      notes: [`${plural(r.length, "new admission")}: ${boys} boys, ${r.length - boys} girls.`],
    };
  },
};

const leavers: ReportDef = {
  slug: "leavers", group: "administrative", title: "Withdrawn and transferred students",
  blurb: "Students who left in a date range (withdrawn, transferred out or graduated), with the reason and their last class.",
  permission: "reports.admin", features: ["academics"], filters: ["dates", "status"], statusLabel: "Left as",
  statuses: [{ value: "left", label: "Withdrawn or transferred" }, { value: "withdrawn", label: "Withdrawn" }, { value: "transferred", label: "Transferred out" },
    { value: "graduated", label: "Graduated" }, { value: "all", label: "All leavers" }],
  async run(tx, f) {
    const r = await table(tx, sql`
      select h.effective_on, s.admission_no, ${NAME} as name, ${lastClass} as arm, h.to_status, h.reason, h.destination_school, h.recorded_by_name
      from student_status_history h join students s on s.id = h.student_id
      where h.to_status <> 'active' and h.effective_on between ${f.from}::date and ${f.to}::date
        and case ${f.status ?? "left"}::text when 'all' then true when 'left' then h.to_status in ('withdrawn', 'transferred') else h.to_status = ${f.status ?? ""}::text end
      order by h.effective_on, s.last_name`);
    return {
      subtitle: words(rangeWords(f), f.status !== "all" && (leavers.statuses!.find((x) => x.value === f.status)?.label)),
      columns: [{ label: "Date", kind: "date" }, { label: "Admission no." }, { label: "Name" }, { label: "Last class" }, { label: "Left as" },
        { label: "Reason" }, { label: "New school" }, { label: "Recorded by" }],
      rows: r.map((x) => [x.effective_on, x.admission_no, x.name, x.arm, STUDENT_STATUS_LABELS[x.to_status as string] ?? x.to_status, x.reason,
        x.destination_school, x.recorded_by_name]),
      notes: [`${plural(r.length, "student")}. Their records, results and fees history are kept.`],
    };
  },
};

const staffRecords: ReportDef = {
  slug: "staff", group: "administrative", title: "Staff records",
  blurb: "Staff with position, department, employment type and date, contact details and sign-in role.",
  permission: "reports.admin", features: ["academics"], filters: ["status"], statusLabel: "Staff",
  statuses: [{ value: "current", label: "Current staff" }, { value: "exited", label: "Staff who left" }, { value: "all", label: "All staff" }],
  async run(tx, f) {
    const r = await table(tx, sql`
      select st.staff_no, coalesce(st.title || ' ', '') || st.first_name || ' ' || st.last_name as name, p.name as position, d.name as department,
             st.employment_type, st.employed_on, st.phone, st.email::text as email, st.status, st.exited_on, m.role
      from staff st left join positions p on p.id = st.position_id left join departments d on d.id = st.department_id
      left join memberships m on m.user_id = st.user_id and m.school_id = st.school_id and m.status = 'active'
      where case ${f.status ?? "current"}::text when 'current' then st.status <> 'exited' when 'exited' then st.status = 'exited' else true end
      order by st.status = 'exited', st.last_name, st.first_name`);
    return {
      subtitle: staffRecords.statuses!.find((x) => x.value === f.status)?.label ?? "",
      columns: [{ label: "Staff no." }, { label: "Name" }, { label: "Position" }, { label: "Department" }, { label: "Employment" },
        { label: "Employed", kind: "date" }, { label: "Phone" }, { label: "Email" }, { label: "Status" }, { label: "Sign-in" }],
      rows: r.map((x) => [x.staff_no, x.name, x.position, x.department, EMPLOYMENT_TYPES[x.employment_type as string] ?? x.employment_type, x.employed_on,
        x.phone, x.email, (STAFF_STATUS_LABELS[x.status as string] ?? x.status) + (x.exited_on ? ` (${fmtDate(String(x.exited_on))})` : ""),
        x.role ? ROLE_LABELS[x.role as SchoolRole] : "No sign-in"]),
      notes: [plural(r.length, "staff member") + "."],
    };
  },
};

const guardians: ReportDef = {
  slug: "guardians", group: "administrative", title: "Parent and guardian records",
  blurb: "Parents and guardians with contact details, their children and classes, and whether they can sign in to the parent portal.",
  permission: "reports.admin", features: ["academics"], filters: ["status"], statusLabel: "Guardians of",
  statuses: [{ value: "current", label: "Current students" }, { value: "all", label: "All students, including leavers" }],
  async run(tx, f) {
    const current = f.status !== "all";
    const r = await table(tx, sql`
      select fa.name as family, coalesce(g.title || ' ', '') || g.full_name as name, g.phone, g.email::text as email, g.occupation,
             string_agg(distinct sg.relationship, ', ') as relationship,
             string_agg(s.first_name || ' ' || s.last_name || coalesce(' (' || ${lastClass} || ')', ''), '; ' order by s.first_name || ' ' || s.last_name) as children,
             exists (select 1 from memberships m where m.user_id = g.user_id and m.school_id = g.school_id and m.role = 'parent' and m.status = 'active') as portal
      from guardians g left join families fa on fa.id = g.family_id
      join student_guardians sg on sg.guardian_id = g.id join students s on s.id = sg.student_id
      where (not ${current} or s.status = 'active')
      group by g.id, fa.name order by fa.name nulls last, g.full_name`);
    const portal = r.filter((x) => x.portal).length;
    return {
      subtitle: current ? "Guardians of current students" : "All guardians",
      columns: [{ label: "Family" }, { label: "Name" }, { label: "Relationship" }, { label: "Phone" }, { label: "Email" }, { label: "Occupation" },
        { label: "Children" }, { label: "Parent portal" }],
      rows: r.map((x) => [x.family, x.name, cap(x.relationship as string), x.phone, x.email, x.occupation, x.children, x.portal ? "Yes" : "No"]),
      notes: [`${plural(r.length, "guardian")}; ${portal} can sign in to the parent portal.`],
    };
  },
};

export const REPORTS: ReportDef[] = [
  classList, attendance, subjectPerformance, classPerformance, broadsheet, history, promotion,
  feesBilled, feesCollected, outstanding, paymentHistory, statementReport, incomeExpenditure, salaries,
  enrolment, admissions, leavers, staffRecords, guardians,
];

export function reportBySlug(slug: string) {
  return REPORTS.find((r) => r.slug === slug) ?? null;
}

export type { ReportTable };
