import type { Metadata } from "next";
import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { requireSchoolUser, contextOf, getSchoolFeatures } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { auditLogs, memberships, schools, features as featuresT, plans } from "@/lib/db/schema";
import { MODULES, canUseModule } from "@/lib/features";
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
    return { school, counts, feats, recent };
  });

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
      {data.school.status === "trial" ? (
        <Notice tone="warn">This school is on a trial of the {data.school.plan} plan{data.school.ends ? ` until ${formatDate(data.school.ends)}` : ""}.</Notice>
      ) : null}

      {role === "school_admin" ? (
        <>
          <StatRow>
            <Stat value={count("school_admin")} label="Administrators" />
            <Stat value={count("bursar")} label="Bursars" />
            <Stat value={count("teacher")} label="Teachers" />
            <Stat value={count("parent")} label="Parent accounts" />
            <Stat value={data.school.plan} label="Plan" note={`${enabled.size} of ${data.feats.length} features`} />
          </StatRow>
          <Notice>
            Students, classes, fees and results start appearing here as each module is built. The figures above come
            straight from the database. Nothing on this page is a placeholder number.
          </Notice>
        </>
      ) : null}

      <div className="grid gap-x-8 lg:grid-cols-2">
        <Section title={role === "parent" ? "What you will be able to see" : "Your modules"}>
          <ul>
            {myModules.map((m) => (
              <li key={m.slug} className="flex items-center justify-between gap-3 border-b border-rule py-2.5">
                <span className="min-w-0"><b>{m.label}</b><br /><span className="text-sm text-muted">{m.blurb}</span></span>
                <Link href={`/m/${m.slug}`} className="btn btn-ghost btn-sm flex-none">Open</Link>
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
