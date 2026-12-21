import type { Metadata } from "next";
import { asc } from "drizzle-orm";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { plans } from "@/lib/db/schema";
import { PageHeader } from "@/components/ui";
import { NewSchoolForm } from "./new-school-form";

export const metadata: Metadata = { title: "Add a school" };

export default async function NewSchool() {
  const me = await requirePlatformAdmin();
  const planRows = await withContext({ userId: me.userId, schoolId: null }, (tx) => tx.select().from(plans).orderBy(asc(plans.sortOrder)));
  return (
    <>
      <PageHeader title="Add a school" intro="Creates the school's private space and its first administrator account." />
      <NewSchoolForm plans={planRows.map((p) => ({ value: p.key, label: `${p.name}: ${p.description}` }))} />
    </>
  );
}
