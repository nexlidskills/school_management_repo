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

export const metadata: Metadata = { title: "Schools" };

export default async function PlatformHome() {
  const me = await requirePlatformAdmin();
  const rows = await withContext({ userId: me.userId, schoolId: null }, (tx) =>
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
      .orderBy(asc(schools.name)),
  );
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
        <Stat value={rows.reduce((a, r) => a + r.staff, 0)} label="Staff accounts" />
        <Stat value={rows.reduce((a, r) => a + r.parents, 0)} label="Parent accounts" />
      </StatRow>
      <div className="tbl-wrap max-w-full overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>School</th><th>Location</th><th>Plan</th><th>Subscription ends</th><th className="text-right">Staff</th><th className="text-right">Parents</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/platform/schools/${r.id}`} className="font-bold text-teal underline">{r.name}</Link><br /><span className="text-sm text-muted">{r.code}</span></td>
                <td className="text-sm">{[r.city, r.state].filter(Boolean).join(", ")}</td>
                <td>{r.plan}</td>
                <td className="text-sm">{formatDate(r.ends)}</td>
                <td className="text-right tabular-nums">{r.staff}</td>
                <td className="text-right tabular-nums">{r.parents}</td>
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
