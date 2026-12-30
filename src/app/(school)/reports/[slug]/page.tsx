import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireSchoolUser, contextOf, getSchoolFeatures } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import Link from "next/link";
import { canRun, display, filterQuery, missingFeatures, resolveFilters, type Kind, type ReportTable } from "@/lib/reports/engine";
import { reportBySlug } from "@/lib/reports/defs";
import { FEATURE_NAMES } from "@/lib/reports/names";
import { Empty, Notice, PageHeader } from "@/components/ui";
import { BackLink } from "../../fees/ui";

export async function generateMetadata({ params }: PageProps<"/reports/[slug]">): Promise<Metadata> {
  return { title: reportBySlug((await params).slug)?.title ?? "Report" };
}

const right = (k?: Kind) => k && k !== "text" && k !== "date";

function ResultTable({ t }: { t: ReportTable }) {
  return (
    <div className="tbl-wrap max-w-full overflow-x-auto">
      <table className="tbl">
        <thead>
          <tr>{t.columns.map((c, i) => <th key={i} className={right(c.kind) ? "text-right" : ""}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {t.rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => <td key={j} className={right(t.columns[j]?.kind) ? "text-right tabular-nums whitespace-nowrap" : t.columns[j]?.kind === "date" || t.columns[j]?.nowrap ? "whitespace-nowrap" : ""}>{display(v, t.columns[j]?.kind)}</td>)}
            </tr>
          ))}
          {t.totals ? (
            <tr className="font-semibold">
              {t.totals.map((v, j) => <td key={j} className={right(t.columns[j]?.kind) ? "text-right tabular-nums whitespace-nowrap" : ""}>{v === null ? "" : display(v, t.columns[j]?.kind)}</td>)}
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export default async function ReportPage({ params, searchParams }: PageProps<"/reports/[slug]">) {
  const def = reportBySlug((await params).slug);
  if (!def) notFound();
  const me = await requireSchoolUser();
  const role = me.membership.role;
  if (!canRun(def, role)) redirect("/dashboard?denied=1");
  await requireFeature(me, "reports");
  const features = await getSchoolFeatures(me.membership.schoolId);
  const missing = missingFeatures(def, features);
  const sp = await searchParams;
  const one = (k: string) => { const v = sp[k]; return Array.isArray(v) ? v[0] : v; };

  if (missing.length) {
    return (
      <>
        <BackLink href="/reports">Reports</BackLink>
        <PageHeader title={def.title} intro={def.blurb} />
        <Notice tone="warn">This report needs {missing.map((f) => FEATURE_NAMES[f] ?? f).join(" and ")}, which {missing.length === 1 ? "is" : "are"} not on your school&apos;s plan. Contact the Termly team to add {missing.length === 1 ? "it" : "them"}.</Notice>
      </>
    );
  }

  const data = await withContext(contextOf(me), async (tx) => {
    const { filters, options } = await resolveFilters(tx, def, sp);
    const table = filters.missing.length ? null : await def.run(tx, filters, { role, features });
    return { filters, options, table };
  });
  const { filters: f, options: o, table } = data;
  const uses = (k: Parameters<typeof def.filters.includes>[0]) => def.filters.includes(k);
  const q = filterQuery(def, f);
  const termId = f.term ? String(f.term.id) : def.anyTerm ? "all" : "";

  return (
    <>
      <BackLink href="/reports">Reports</BackLink>
      <PageHeader title={def.title} intro={def.blurb} />

      <form method="get" className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" aria-label="Report filters">
        {uses("session") ? (
          <div>
            <label htmlFor="f-session" className="label">Session</label>
            <select id="f-session" name="session" defaultValue={f.session?.id} className="input">
              {o.sessions.map((s) => <option key={s.id} value={s.id}>{s.name}{s.status === "active" ? " (current)" : ""}</option>)}
            </select>
          </div>
        ) : null}
        {uses("term") || uses("dates") ? (
          <div>
            <label htmlFor="f-term" className="label">Term</label>
            <select id="f-term" name="term" defaultValue={termId} className="input">
              {def.anyTerm ? <option value="all">All terms</option> : null}
              {o.terms.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.session}{t.status === "active" ? " (current)" : ""}</option>)}
            </select>
          </div>
        ) : null}
        {uses("dates") ? (
          <>
            <div>
              <label htmlFor="f-from" className="label">From (optional)</label>
              <input id="f-from" name="from" type="date" defaultValue={one("from") ?? ""} className="input" />
            </div>
            <div>
              <label htmlFor="f-to" className="label">To (optional)</label>
              <input id="f-to" name="to" type="date" defaultValue={one("to") ?? ""} className="input" />
            </div>
          </>
        ) : null}
        {uses("arm") ? (
          <div>
            <label htmlFor="f-arm" className="label">Class</label>
            <select id="f-arm" name="arm" defaultValue={f.arm?.id ?? ""} className="input">
              <option value="">{def.required?.includes("arm") ? "Choose a class" : role === "teacher" ? "All my classes" : "All classes"}</option>
              {o.arms.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </div>
        ) : null}
        {uses("student") ? (
          <div className="lg:col-span-2">
            <label htmlFor="f-student" className="label">Student</label>
            <select id="f-student" name="student" defaultValue={f.student?.id ?? ""} className="input">
              <option value="">Choose a student</option>
              {o.students.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
        ) : null}
        {uses("status") && def.statuses ? (
          <div>
            <label htmlFor="f-status" className="label">{def.statusLabel ?? "Show"}</label>
            <select id="f-status" name="status" defaultValue={f.status ?? undefined} className="input">
              {def.statuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
        ) : null}
        <div><button className="btn">Show report</button></div>
      </form>
      {uses("dates") ? <p className="-mt-4 mb-4 text-sm text-muted">Leave the dates blank for the whole term (up to today).</p> : null}

      {!table ? (
        <Empty>{f.missing.includes("arm") ? "Choose a class to see this report." : "Choose a student to see this report."}</Empty>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm"><b>{table.subtitle}</b> · {table.rows.length} row{table.rows.length === 1 ? "" : "s"}</p>
            {table.rows.length ? (
              <span className="flex flex-wrap gap-2">
                {def.slug === "outstanding" && roleCan(role, "announcements.publish") && features.has("messaging") ? (
                  <Link href={`/fees/reminders?${q}`} className="btn btn-sm">Remind parents who owe</Link>
                ) : null}
                <a href={`/reports/${def.slug}/csv?${q}`} className="btn btn-ghost btn-sm" download>Download CSV</a>
                <a href={`/reports/${def.slug}/pdf?${q}`} className="btn btn-ghost btn-sm" target="_blank" rel="noopener">Download PDF</a>
              </span>
            ) : null}
          </div>
          {table.rows.length ? <ResultTable t={table} /> : <Empty>No records match these filters.</Empty>}
          {table.notes?.length ? (
            <ul className="mt-3 space-y-1 text-sm text-muted">{table.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          ) : null}
        </>
      )}
    </>
  );
}
