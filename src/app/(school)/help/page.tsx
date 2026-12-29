import Link from "next/link";
import type { Metadata } from "next";
import { requireSchoolUser, getSchoolFeatures } from "@/lib/auth/session";
import type { SchoolRole } from "@/lib/permissions";
import { topicsFor } from "@/lib/help";
import { PageHeader } from "@/components/ui";
import { HelpGuide } from "@/components/help-guide";

export const metadata: Metadata = { title: "Help" };

const AS: Record<SchoolRole, string> = {
  school_admin: "a school administrator", bursar: "a bursar", teacher: "a teacher", parent: "a parent or guardian",
};

export default async function HelpPage() {
  const me = await requireSchoolUser();
  const role = me.membership.role;
  const topics = topicsFor(role, await getSchoolFeatures(me.membership.schoolId));
  return (
    <>
      <PageHeader title="Help" intro={`How to use Termly as ${AS[role]}. Only the parts your school uses are shown.`} />
      <HelpGuide topics={topics} />
      <p className="text-sm text-muted">Something not covered here? Ask your school administrator{role === "school_admin" ? ", or contact the Termly team" : ""}. How your records are kept: <Link href="/privacy" className="underline">privacy notice</Link>.</p>
    </>
  );
}
