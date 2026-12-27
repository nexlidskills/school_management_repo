import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { plans, schools } from "@/lib/db/schema";
import { PageHeader, Section, Chip, formatDate } from "@/components/ui";
import { ProfileForm } from "./profile-form";
import { BrandingForm } from "@/components/branding-form";
import { brandFor } from "@/lib/branding";

export const metadata: Metadata = { title: "School settings" };

const LEVELS: Record<string, string> = {
  nursery: "Nursery", primary: "Primary", junior_secondary: "Junior secondary", senior_secondary: "Senior secondary",
};

export default async function SchoolSettings() {
  const me = await requireSchoolUser("school.edit");
  const [s] = await withContext(contextOf(me), (tx) =>
    tx.select({ school: schools, planName: plans.name }).from(schools).innerJoin(plans, eq(plans.id, schools.planId))
      .where(eq(schools.id, me.membership.schoolId)),
  );
  const brand = await brandFor(me.userId, me.membership.schoolId);
  return (
    <>
      <PageHeader title="School settings" intro="These details appear on report cards, receipts and letters." />
      <div className="grid gap-x-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div>
          <Section title="Contact details"><ProfileForm school={s.school} /></Section>
          <Section title="Logo and colour">
            <p className="mb-3 text-sm text-muted">Your logo and colour appear in Termly for your staff and parents, and on report cards, receipts, statements and payslips.</p>
            <BrandingForm schoolName={s.school.name} color={brand.color} logoUrl={brand.logoVersion ? `/school-logo?v=${brand.logoVersion}` : null} />
          </Section>
        </div>
        <Section title="Account">
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">School name</dt><dd>{s.school.name}</dd>
            <dt className="text-muted">School code</dt><dd>{s.school.shortCode}</dd>
            <dt className="text-muted">Levels</dt><dd>{s.school.levels.map((l) => LEVELS[l]).join(", ")}</dd>
            <dt className="text-muted">Plan</dt><dd>{s.planName}</dd>
            <dt className="text-muted">Status</dt><dd><Chip value={s.school.status} /></dd>
            <dt className="text-muted">Subscription ends</dt><dd>{formatDate(s.school.subscriptionEndsOn)}</dd>
          </dl>
          <p className="mt-3 text-sm text-muted">The name, code, plan and subscription are managed by the Termly team.</p>
        </Section>
      </div>
    </>
  );
}
