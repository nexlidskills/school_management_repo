import "server-only";
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "@/lib/db";
import { parseId } from "@/lib/ids";
import type { FeatureKey } from "@/lib/features";
import { roleCan, type Permission, type SchoolRole } from "@/lib/permissions";
import { todayLagos } from "@/lib/school";

/**
 * The reports engine. Each report is a definition: who may run it, which plan
 * features it needs, which filters it takes, and a query that returns a table.
 * Every query runs inside withContext as the signed-in person, so Row-Level
 * Security decides which rows come back: a teacher's class list holds only the
 * teacher's own students, a bursar can never read results, and no school ever
 * sees another school's records.
 */

export type Kind = "text" | "int" | "num" | "pct" | "money" | "date";
export type Column = { label: string; kind?: Kind; nowrap?: boolean };   // nowrap: keep on one line on screen (e.g. phone numbers)
export type Cell = string | number | null;

export type ReportTable = {
  subtitle: string;          // the filters in words, e.g. "First term, 2026/2027 · Primary 4 A"
  columns: Column[];
  rows: Cell[][];
  totals?: Cell[];           // one row in the same shape as rows
  notes?: string[];          // short facts shown under the table and in exports
};

export type Group = "academic" | "financial" | "administrative";
export const GROUPS: { key: Group; title: string; intro: string }[] = [
  { key: "academic", title: "Academic", intro: "Class lists, attendance, results and promotion." },
  { key: "financial", title: "Financial", intro: "Fees billed and collected, debtors, payments, statements, income and expenditure, salaries." },
  { key: "administrative", title: "Administrative", intro: "Enrolment, admissions, leavers, staff, parents and guardians." },
];

export type FilterKey = "session" | "term" | "dates" | "arm" | "student" | "status";

export type ReportDef = {
  slug: string;
  group: Group;
  title: string;
  blurb: string;
  permission: Permission;
  features: FeatureKey[];               // all must be on the school's plan
  filters: FilterKey[];
  required?: FilterKey[];               // the report shows nothing until these are chosen
  anyTerm?: boolean;                    // the term select offers "All terms"
  statuses?: { value: string; label: string }[];   // choices for the "status" filter; the first is the default
  statusLabel?: string;
  run: (tx: Tx, f: Filters, ctx: RunContext) => Promise<ReportTable>;
};

export type RunContext = { role: SchoolRole; features: Set<string> };

export type TermInfo = { id: number; name: string; session_id: number; session: string; starts_on: string; ends_on: string; status: string };
export type SessionInfo = { id: number; name: string; starts_on: string; ends_on: string; status: string };

export type Filters = {
  term: TermInfo | null;
  session: SessionInfo | null;
  from: string;
  to: string;
  arm: { id: number; label: string } | null;
  student: { id: number; name: string } | null;
  status: string | null;
  missing: FilterKey[];                 // required filters not chosen yet
};

export type FilterOptions = {
  terms: TermInfo[];
  sessions: SessionInfo[];
  arms: { id: number; label: string }[];
  students: { id: number; label: string }[];
};

export function canRun(def: ReportDef, role: SchoolRole) {
  return roleCan(role, def.permission);
}

export function missingFeatures(def: ReportDef, features: Set<string>) {
  return def.features.filter((f) => !features.has(f));
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: unknown) => (typeof v === "string" && DATE.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export type Params = Record<string, string | string[] | undefined>;

/** Reads the filters from the URL, falling back to the current term and session. */
export async function resolveFilters(tx: Tx, def: ReportDef, sp: Params): Promise<{ filters: Filters; options: FilterOptions }> {
  const uses = (k: FilterKey) => def.filters.includes(k);
  const terms = await rows<TermInfo>(tx, sql`
    select t.id, t.name, t.session_id, s.name as session, t.starts_on, t.ends_on, t.status
    from terms t join academic_sessions s on s.id = t.session_id
    where t.status <> 'planned' or t.starts_on <= app.lagos_today()
    order by t.starts_on desc`);
  const sessions = await rows<SessionInfo>(tx, sql`
    select id, name, starts_on, ends_on, status from academic_sessions
    where status <> 'planned' or starts_on <= app.lagos_today() order by starts_on desc`);
  const current = terms.find((t) => t.status === "active") ?? terms[0] ?? null;

  const rawTerm = first(sp.term);
  let term: TermInfo | null = null;
  if (uses("term") || uses("dates")) {
    if (def.anyTerm && (rawTerm === "all" || rawTerm === undefined)) term = rawTerm === "all" ? null : current;
    else term = terms.find((t) => t.id === parseId(rawTerm)) ?? current;
  }
  const session = uses("session")
    ? sessions.find((s) => s.id === parseId(first(sp.session))) ?? sessions.find((s) => s.status === "active") ?? sessions[0] ?? null
    : term ? sessions.find((s) => s.id === term!.session_id) ?? null : null;

  // Dates: blank means the whole of the chosen term (up to today).
  const today = todayLagos();
  const base = term ?? current;
  let from = validDate(first(sp.from)) ?? base?.starts_on ?? today.slice(0, 4) + "-01-01";
  let to = validDate(first(sp.to)) ?? (base ? (base.ends_on < today ? base.ends_on : today) : today);
  if (to < from) [from, to] = [to, from];

  // Arms with students the person may see in the session (Row-Level Security filters enrolments).
  const armSession = session?.id ?? term?.session_id ?? null;
  const arms = uses("arm") ? await rows<{ id: number; label: string }>(tx, sql`
    select a.id, c.name || ' ' || a.name as label from class_arms a join classes c on c.id = a.class_id
    where exists (select 1 from enrollments e where e.class_arm_id = a.id
                  and (${armSession}::bigint is null or e.session_id = ${armSession}::bigint))
    order by c.sort_order, a.name`) : [];
  const armId = parseId(first(sp.arm));
  const arm = arms.find((a) => a.id === armId) ?? null;

  const students = uses("student") ? await rows<{ id: number; label: string }>(tx, sql`
    select s.id, s.last_name || ' ' || s.first_name || ' (' || s.admission_no || ')' ||
           case when s.status <> 'active' then ' – ' || s.status else '' end as label
    from students s order by s.status <> 'active', s.last_name, s.first_name`) : [];
  const studentId = parseId(first(sp.student));
  const st = students.find((s) => s.id === studentId);
  const student = st ? { id: st.id, name: st.label } : null;

  const rawStatus = first(sp.status);
  const status = def.statuses ? (def.statuses.find((s) => s.value === rawStatus) ?? def.statuses[0]).value : null;

  const missing = (def.required ?? []).filter((k) => (k === "arm" && !arm) || (k === "student" && !student) || (k === "term" && !term));
  return {
    filters: { term, session, from, to, arm, student, status, missing },
    options: { terms, sessions, arms, students },
  };
}

/** The query string for the export links, with only the filters the report uses. */
export function filterQuery(def: ReportDef, f: Filters) {
  const q = new URLSearchParams();
  if (def.filters.includes("session") && f.session) q.set("session", String(f.session.id));
  if (def.filters.includes("term") || def.filters.includes("dates")) q.set("term", f.term ? String(f.term.id) : "all");
  if (def.filters.includes("dates")) { q.set("from", f.from); q.set("to", f.to); }
  if (def.filters.includes("arm") && f.arm) q.set("arm", String(f.arm.id));
  if (def.filters.includes("student") && f.student) q.set("student", String(f.student.id));
  if (def.filters.includes("status") && f.status) q.set("status", f.status);
  return q.toString();
}

/** School name for export headings. */
export async function schoolName(tx: Tx) {
  return (await one<{ name: string }>(tx, sql`select name from schools where id = app.current_school_id()`))?.name ?? "";
}

// ---------------------------------------------------------------------------
// Formatting shared by the page, CSV and PDF
// ---------------------------------------------------------------------------
const nf = new Intl.NumberFormat("en-NG");
const nf2 = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf1 = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function fmtDate(d: string) {
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(new Date(d.length === 10 ? d + "T12:00:00+01:00" : d));
}

/** Text for the page and PDF. Money is shown in naira; the PDF fonts have no naira sign, so "NGN" is used there. */
export function display(v: Cell, kind: Kind = "text", currency = "₦"): string {
  if (v === null || v === "") return kind === "text" ? "" : "—";
  switch (kind) {
    case "money": return (Number(v) < 0 ? "−" : "") + currency + nf2.format(Math.abs(Number(v)) / 100);
    case "int": return nf.format(Number(v));
    case "num": return nf1.format(Number(v));
    case "pct": return nf1.format(Number(v)) + "%";
    case "date": return fmtDate(String(v));
    default: return String(v);
  }
}

/** Plain values for CSV: numbers without separators so spreadsheets can sum them; money in naira. */
export function plain(v: Cell, kind: Kind = "text"): string {
  if (v === null) return "";
  switch (kind) {
    case "money": return (Number(v) / 100).toFixed(2);
    case "num": case "pct": return Number(v).toFixed(1);
    case "int": return String(Math.round(Number(v)));
    default: return String(v);
  }
}

// A plain number (such as -5.00) is left alone; any other text starting with = + - @ is defused with a leading apostrophe.
const cell = (v: string) => /^-?\d+(\.\d+)?$/.test(v) ? v
  : /[",\r\n]/.test(v) || /^[=+\-@\t\r]/.test(v) ? `"${v.replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"` : v;

/** CSV with a byte-order mark (Excel reads it as UTF-8) and formula-injection escaping. */
export function toCsv(title: string, school: string, t: ReportTable) {
  const lines: string[][] = [[title], [school], [t.subtitle], []];
  lines.push(t.columns.map((c) => c.label + (c.kind === "money" ? " (NGN)" : "")));
  for (const r of t.rows) lines.push(r.map((v, i) => plain(v, t.columns[i]?.kind)));
  if (t.totals) lines.push(t.totals.map((v, i) => plain(v, t.columns[i]?.kind)));
  if (t.notes?.length) { lines.push([]); for (const n of t.notes) lines.push([n]); }
  return "\uFEFF" + lines.map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function exportName(title: string, t: ReportTable) {
  return `${title} ${t.subtitle}`.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120);
}
