import type { Metadata } from "next";
import { desc } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import { PageHeader } from "@/components/ui";
import { ActivityTable } from "@/components/activity-table";

export const metadata: Metadata = { title: "Activity log" };

export default async function ActivityPage() {
  const me = await requireSchoolUser("audit.view");
  // Row-Level Security limits this query to the current school's entries.
  const rows = await withContext(contextOf(me), (tx) =>
    tx.select().from(auditLogs).orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(200),
  );
  return (
    <>
      <PageHeader title="Activity log"
        intro="Every important action in your school is recorded here. Entries cannot be edited or deleted, by anyone." />
      <ActivityTable rows={rows} />
    </>
  );
}
