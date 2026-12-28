import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq, sql } from "drizzle-orm";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { memberships, plans, schools } from "@/lib/db/schema";
import { Chip, PageHeader, Section, Stat, StatRow, formatDate } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { testAiConnection } from "@/app/actions/ai";
import { AI_MODEL, aiConfigured } from "@/lib/ai/client";
import { needsAttention, schoolStats, sinceText } from "@/lib/platform-stats";

export const metadata: Metadata = { title: "Schools" };

export default async function PlatformHome() {
  const me = await requirePlatformAdmin();
  const { rows, stats } = await withContext({ userId: me.userId, schoolId: null }, async (tx) => ({ stats: await schoolStats(tx), rows: await
    tx.select({
      id: schools.id, name: schools.name, code: schools.shortCode, city: schools.city, state: schools.state,
      status: schools.status, plan: plans.name, ends: schools.subscriptionEndsOn,
      staff: sql<number>`count(${memberships.id}) filter (where ${memberships.role} <> 'parent' and ${memberships.status} = 'active')::int`,
      parents: sql<number>`count(${memberships.id}) filter (where ${memberships.role} = 'parent' and ${memberships.status} = 'active')::int`,
    })
      .from(schools)
      .innerJoin(plans, eq(plans.id, schools.planId))
      .leftJoin(memberships, eq(memberships.schoolId, schools.id))
      .groupBy(schools.id, plans.name)
      .orderBy(asc(schools.name)) }),
  );
  const st = (id: number) => stats.get(id);
  const sum = (k: "students_active" | "teachers" | "users_active_7d") => rows.reduce((a, r) => a + (st(r.id)?.[k] ?? 0), 0);
  const attention = needsAttention(rows, stats);
  const by = (s: string) => rows.filter((r) => r.status === s).length;

  return (
    <>
      <PageHeader title="Schools on the platform"
        intro="Each school's records are separated by the database. As platform administrator you manage accounts, plans and features."
        actions={<Link href="/platform/schools/new" className="btn">Add a school</Link>} />
      <StatRow>
        <Stat value={rows.length} label="Schools" />
        <Stat value={by("active")} label="Active" />
        <Stat value={by("trial")} label="On trial" />
        <Stat value={by("suspended")} label="Suspended" />
        <Stat value={sum("students_active").toLocaleString("en-GB")} label="Students (active)" />
        <Stat value={rows.reduce((a, r) => a + r.staff, 0)} label="Staff accounts" />
        <Stat value={rows.reduce((a, r) => a + r.parents, 0)} label="Parent accounts" />
        <Stat value={sum("users_active_7d")} label="People active this week" />
      </StatRow>
      {attention.length ? (
        <Section title="Needs attention">
          <ul className="text-sm">
            {attention.map((a) => (
              <li key={a.id} className="border-b border-rule py-2"><Link href={`/platform/schools/${a.id}`} className="font-bold text-teal underline">{a.name}</Link>: {a.out.join("; ")}</li>
            ))}
          </ul>
        </Section>
      ) : null}
      {/* A download from a route handler, so a plain link. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <p className="mb-2 text-right text-sm"><a href="/platform/schools/export" className="text-teal underline">Download all counts (CSV, for billing)</a></p>
      <div className="tbl-wrap max-w-full overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>School</th><th>Location</th><th>Plan</th><th>Subscription ends</th><th className="text-right">Students</th><th className="text-right">Staff sign-ins</th><th className="text-right">Parent sign-ins</th><th>Last active</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/platform/schools/${r.id}`} className="font-bold text-teal underline">{r.name}</Link><br /><span className="text-sm text-muted">{r.code}</span></td>
                <td className="text-sm">{[r.city, r.state].filter(Boolean).join(", ")}</td>
                <td>{r.plan}</td>
                <td className="text-sm">{formatDate(r.ends)}</td>
                <td className="text-right tabular-nums font-bold">{st(r.id)?.students_active ?? 0}</td>
                <td className="text-right tabular-nums">{r.staff}</td>
                <td className="text-right tabular-nums">{r.parents}</td>
                <td className="text-sm">{sinceText(st(r.id)?.last_activity ?? null)}</td>
                <td><Chip value={r.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Section title="AI assistant">
        <p className="mb-3 text-sm text-muted">
          {aiConfigured()
            ? <>Connected to the AI provider (model <code>{AI_MODEL}</code>). Switch the AI assistant on for each school that buys it, under that school&apos;s features.</>
            : <>Not connected. Add <code>ANTHROPIC_API_KEY</code> to the website&apos;s environment variables in Vercel, then redeploy.</>}
        </p>
        <ActionForm action={testAiConnection} submit="Test AI connection" inline buttonClass="btn btn-ghost btn-sm" pendingLabel="Testing…" />
      </Section>
    </>
  );
}
