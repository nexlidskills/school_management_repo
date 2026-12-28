import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { auditLogs, features, memberships, planFeatures, plans, schoolFeatureOverrides, schools, users } from "@/lib/db/schema";
import { setSchoolFeature } from "@/app/actions/platform";
import { Chip, PageHeader, Section } from "@/components/ui";
import { ActivityTable } from "@/components/activity-table";
import { formatPhone } from "@/lib/identifiers";
import { AccountForm } from "./account-form";
import { ResetAdminPassword } from "./reset-admin";
import { BrandingForm } from "@/components/branding-form";
import { schoolStats, setupSteps, sinceText } from "@/lib/platform-stats";
import { Stat, StatRow } from "@/components/ui";

export const metadata: Metadata = { title: "School account" };

export default async function SchoolAccount({ params }: PageProps<"/platform/schools/[id]">) {
  const me = await requirePlatformAdmin();
  const schoolId = parseId((await params).id);
  if (!schoolId) notFound();

  const d = await withContext({ userId: me.userId, schoolId: null }, async (tx) => {
    const [row] = await tx.select({ school: schools, planKey: plans.key }).from(schools)
      .innerJoin(plans, eq(plans.id, schools.planId)).where(eq(schools.id, schoolId));
    if (!row) return null;
    const school = { ...row.school, planKey: row.planKey };
    const planRows = await tx.select().from(plans).orderBy(asc(plans.sortOrder));
    const feats = await tx.select().from(features).orderBy(asc(features.sortOrder));
    const inPlan = new Set((await tx.select({ key: features.key }).from(planFeatures)
      .innerJoin(features, eq(features.id, planFeatures.featureId))
      .where(eq(planFeatures.planId, school.planId))).map((r) => r.key));
    const overrides = new Map((await tx.select({ key: features.key, enabled: schoolFeatureOverrides.enabled }).from(schoolFeatureOverrides)
      .innerJoin(features, eq(features.id, schoolFeatureOverrides.featureId))
      .where(eq(schoolFeatureOverrides.schoolId, schoolId))).map((o) => [o.key, o.enabled]));
    const admins = await tx.select({ userId: users.id, name: users.fullName, email: users.email, phone: users.phone, title: memberships.title, status: memberships.status })
      .from(memberships).innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.schoolId, schoolId), eq(memberships.role, "school_admin")));
    const log = await tx.select().from(auditLogs).where(eq(auditLogs.schoolId, schoolId)).orderBy(desc(auditLogs.createdAt)).limit(25);
    const ai = await rows<{ month: string; requests: number; items: number; input_tokens: number; output_tokens: number; failed: number }>(tx, sql`
      select month::text, requests::int, items::int, input_tokens::int, output_tokens::int, failed::int from app.platform_ai_usage(${schoolId})`);
    const logo = await rows<{ v: string }>(tx, sql`select extract(epoch from updated_at)::bigint::text as v from school_logos where school_id = ${schoolId}`);
    const stats = (await schoolStats(tx)).get(schoolId);
    return { stats, school, planRows, feats, inPlan, overrides, admins, log, ai, logoVersion: logo[0]?.v ?? null };
  });
  if (!d) notFound();
  const { school } = d;

  return (
    <>
      <PageHeader title={school.name} intro={<>{school.shortCode} · {[school.city, school.state].filter(Boolean).join(", ")} · <Chip value={school.status} /></>} />
      {(() => {
        const s = d.stats; const n = (v: number | undefined) => (v ?? 0).toLocaleString("en-GB");
        const steps = setupSteps(s);
        return (
          <>
            <StatRow>
              <Stat value={n(s?.students_active)} label="Students (active)" note={`${n(s?.students_new_this_term)} new this term · ${n(s?.students_left)} left`} />
              <Stat value={n(s?.staff_records)} label="Staff records" note={`${n(s?.admins)} admin · ${n(s?.bursars)} bursar · ${n(s?.teachers)} teachers signing in`} />
              <Stat value={n(s?.parent_accounts)} label="Parents signing in" note={`of ${n(s?.guardians)} parents recorded · ${n(s?.families)} families`} />
              <Stat value={n(s?.classes)} label="Classes" note={`${n(s?.subjects)} subjects`} />
              <Stat value={sinceText(s?.last_activity ?? null)} label="Last active" note={`${n(s?.users_active_7d)} people this week`} />
            </StatRow>
            <div className="grid gap-x-10 lg:grid-cols-2">
              <Section title={`This term${s?.current_term ? `: ${s.current_term}` : ""}`}>
                <table className="tbl"><tbody>
                  {([["Registers taken", s?.registers_this_term], ["Class results published", s?.results_published_this_term],
                    ["Report cards published (all time)", s?.report_cards_published], ["Fee lines set up", s?.fee_setup_this_term],
                    ["Bills issued", s?.bills_this_term], ["Payments recorded", s?.payments_this_term],
                    ["Announcements published (all time)", s?.announcements_published], ["Phones with notifications on", s?.phones_with_notifications]] as [string, number | undefined][])
                    .map(([k, v]) => <tr key={k}><td>{k}</td><td className="text-right tabular-nums">{n(v)}</td></tr>)}
                </tbody></table>
                <p className="mt-2 text-sm text-muted">Counts only. Amounts of money and student records are not shown to the platform team.</p>
              </Section>
              <Section title={`Setting up: ${steps.filter((x) => x.done).length} of ${steps.length} done`}>
                <ul className="text-sm">
                  {steps.map((x) => <li key={x.label} className="border-b border-rule py-1.5">{x.done ? "✅" : "⬜"} {x.label}</li>)}
                </ul>
              </Section>
            </div>
          </>
        );
      })()}
      <div className="grid gap-x-10 lg:grid-cols-2">
        <Section title="Account and plan">
          <AccountForm school={{ id: school.id, status: school.status, planKey: school.planKey, ends: school.subscriptionEndsOn }}
            plans={d.planRows.map((p) => ({ value: p.key, label: p.name }))} />
          <p className="mt-3 text-sm text-muted">Suspending a school signs its users out and blocks sign-in. Its data is kept.</p>
        </Section>
        <Section title="Administrators">
          <ul>
            {d.admins.map((a, i) => (
              <li key={i} className="flex items-start justify-between gap-2 border-b border-rule py-2.5">
                <span><b>{a.name}</b> <span className="text-sm text-muted">{a.title}</span><br />
                  <span className="text-sm text-muted">{[a.email, formatPhone(a.phone)].filter(Boolean).join(" · ")}</span>
                  {a.status === "active" ? <ResetAdminPassword schoolId={d.school.id} userId={a.userId} name={a.name} /> : null}</span>
                <Chip value={a.status} />
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-muted">If an administrator is locked out and no other administrator at the school can help, reset their password here. Give the new temporary password in person or by phone, never by email. Student and family records are not visible to the platform team.</p>
        </Section>
      </div>

      <Section title="Features for this school">
        <p className="mb-3 text-sm text-muted">Each feature follows the plan unless you switch it on or off for this school. The database enforces the result.</p>
        <div className="tbl-wrap max-w-full overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Feature</th><th>On the plan?</th><th>Result</th><th>Change</th></tr></thead>
            <tbody>
              {d.feats.map((f) => {
                const ov = d.overrides.get(f.key);
                const on = ov ?? d.inPlan.has(f.key);
                const mode = ov === undefined ? "plan" : ov ? "on" : "off";
                return (
                  <tr key={f.key}>
                    <td><b>{f.name}</b><br /><span className="text-sm text-muted">{f.description}</span></td>
                    <td>{d.inPlan.has(f.key) ? "Yes" : "No"}</td>
                    <td>{on ? <Chip value={ov === true ? "add-on" : "on"} label={ov === true ? "On (add-on)" : "On"} />
                      : <Chip value={ov === false ? "removed" : "off"} label={ov === false ? "Off (removed)" : "Off"} />}</td>
                    <td>
                      <div className="flex gap-1.5">
                        {(["plan", "on", "off"] as const).map((m) => (
                          <form key={m} action={setSchoolFeature}>
                            <input type="hidden" name="schoolId" value={school.id} />
                            <input type="hidden" name="featureKey" value={f.key} />
                            <input type="hidden" name="mode" value={m} />
                            <button className={`btn btn-sm ${mode === m ? "" : "btn-ghost"}`} aria-pressed={mode === m}>
                              {m === "plan" ? "Follow plan" : m === "on" ? "Force on" : "Force off"}
                            </button>
                          </form>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Logo and colour">
        <BrandingForm schoolId={school.id} schoolName={school.name} color={school.brandColor}
          logoUrl={d.logoVersion ? `/platform/schools/${school.id}/logo?v=${d.logoVersion}` : null} />
      </Section>

      <Section title="AI assistant use">
        {d.ai.length === 0 ? <p className="text-sm text-muted">No AI requests yet. The AI assistant is an add-on: switch it on under Features for this school.</p> : (
          <div className="tbl-wrap max-w-full overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Month</th><th className="text-right">Requests</th><th className="text-right">Drafts</th><th className="text-right">Input tokens</th><th className="text-right">Output tokens</th><th className="text-right">Failed</th></tr></thead>
              <tbody>
                {d.ai.map((m) => (
                  <tr key={m.month}>
                    <td>{new Date(m.month).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</td>
                    <td className="text-right tabular-nums">{m.requests}</td>
                    <td className="text-right tabular-nums">{m.items}</td>
                    <td className="text-right tabular-nums">{m.input_tokens.toLocaleString("en-GB")}</td>
                    <td className="text-right tabular-nums">{m.output_tokens.toLocaleString("en-GB")}</td>
                    <td className="text-right tabular-nums">{m.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Account activity"><ActivityTable rows={d.log} /></Section>
    </>
  );
}
