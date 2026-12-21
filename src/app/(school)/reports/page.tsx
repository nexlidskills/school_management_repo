import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSchoolUser, getSchoolFeatures } from "@/lib/auth/session";
import { requireFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { GROUPS, canRun, missingFeatures } from "@/lib/reports/engine";
import { REPORTS } from "@/lib/reports/defs";
import { FEATURE_NAMES } from "@/lib/reports/names";
import { PageHeader, Section } from "@/components/ui";

export const metadata: Metadata = { title: "Reports" };

export default async function ReportsPage() {
  const me = await requireSchoolUser();
  const role = me.membership.role;
  if (!roleCan(role, "reports.academic") && !roleCan(role, "reports.financial") && !roleCan(role, "reports.admin")) redirect("/dashboard?denied=1");
  await requireFeature(me, "reports");
  const features = await getSchoolFeatures(me.membership.schoolId);
  const mine = REPORTS.filter((r) => canRun(r, role));

  return (
    <>
      <PageHeader title="Reports" intro={role === "teacher"
        ? "Reports for the classes you teach. Choose filters, then view on screen or download as CSV (Excel) or PDF."
        : "Choose a report, set the filters, then view it on screen or download it as CSV (Excel) or PDF. Every download is recorded in the activity log."} />
      {GROUPS.map((g) => {
        const list = mine.filter((r) => r.group === g.key);
        if (!list.length) return null;
        return (
          <Section key={g.key} title={`${g.title} reports`} aside={<span className="text-sm text-muted">{g.intro}</span>}>
            <ul className="grid gap-3 md:grid-cols-2">
              {list.map((r) => {
                const missing = missingFeatures(r, features);
                return (
                  <li key={r.slug} className="rounded-lg border border-rule p-4">
                    {missing.length ? <b className="text-muted">{r.title}</b> : <Link href={`/reports/${r.slug}`} className="font-bold text-teal underline">{r.title}</Link>}
                    <p className="mt-1 text-sm text-muted">{r.blurb}</p>
                    {missing.length ? <p className="mt-2"><span className="chip">Needs {missing.map((f) => FEATURE_NAMES[f] ?? f).join(" and ")} on your plan</span></p> : null}
                  </li>
                );
              })}
            </ul>
          </Section>
        );
      })}
      {roleCan(role, "audit.view") ? (
        <p className="text-sm text-muted">Looking for who changed what? See the <Link href="/activity" className="text-teal underline">activity log</Link>.</p>
      ) : null}
    </>
  );
}
