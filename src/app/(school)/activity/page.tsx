import type { Metadata } from "next";
import { desc, sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import { PageHeader } from "@/components/ui";
import { ActivityTable } from "@/components/activity-table";
import { PAGE_SIZE, pageFrom } from "@/lib/paging";
import { Pager } from "@/components/pager";

export const metadata: Metadata = { title: "Activity log" };

export default async function ActivityPage({ searchParams }: PageProps<"/activity">) {
  const me = await requireSchoolUser("audit.view");
  const sp = await searchParams;
  const page = pageFrom(sp.page);
  // Row-Level Security limits these queries to the current school's entries.
  const { rows, total } = await withContext(contextOf(me), async (tx) => ({
    rows: await tx.select().from(auditLogs).orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
    total: (await tx.select({ n: sql<number>`count(*)::int` }).from(auditLogs))[0].n,
  }));
  return (
    <>
      <PageHeader title="Activity log"
        intro="Every important action in your school is recorded here. Entries cannot be edited or deleted, by anyone." />
      <ActivityTable rows={rows} />
      <Pager info={{ page, size: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) }} path="/activity" params={sp} />
    </>
  );
}
