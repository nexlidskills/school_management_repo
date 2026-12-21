import type { Metadata } from "next";
import { desc, eq, sql } from "drizzle-orm";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { auditLogs, schools } from "@/lib/db/schema";
import { PageHeader } from "@/components/ui";
import { ActivityTable } from "@/components/activity-table";
import { PAGE_SIZE, pageFrom } from "@/lib/paging";
import { Pager } from "@/components/pager";

export const metadata: Metadata = { title: "Platform activity" };

export default async function PlatformActivity({ searchParams }: PageProps<"/platform/activity">) {
  const me = await requirePlatformAdmin();
  const sp = await searchParams;
  const page = pageFrom(sp.page);
  const { rows, total } = await withContext({ userId: me.userId, schoolId: null }, async (tx) => ({
    rows: await tx.select({
      id: auditLogs.id, createdAt: auditLogs.createdAt, actorName: auditLogs.actorName, actorRole: auditLogs.actorRole,
      action: auditLogs.action, summary: auditLogs.summary, changes: auditLogs.changes, ip: auditLogs.ip, schoolName: schools.name,
    })
      .from(auditLogs).leftJoin(schools, eq(schools.id, auditLogs.schoolId))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
    total: (await tx.select({ n: sql<number>`count(*)::int` }).from(auditLogs))[0].n,
  }));
  return (
    <>
      <PageHeader title="Platform activity" intro="Activity across all schools. Entries cannot be edited or deleted." />
      <ActivityTable rows={rows} showSchool />
      <Pager info={{ page, size: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) }} path="/platform/activity" params={sp} />
    </>
  );
}
