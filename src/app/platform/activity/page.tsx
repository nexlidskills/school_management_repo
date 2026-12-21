import type { Metadata } from "next";
import { desc, eq } from "drizzle-orm";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { auditLogs, schools } from "@/lib/db/schema";
import { PageHeader } from "@/components/ui";
import { ActivityTable } from "@/components/activity-table";

export const metadata: Metadata = { title: "Platform activity" };

export default async function PlatformActivity() {
  const me = await requirePlatformAdmin();
  const rows = await withContext({ userId: me.userId, schoolId: null }, (tx) =>
    tx.select({
      id: auditLogs.id, createdAt: auditLogs.createdAt, actorName: auditLogs.actorName, actorRole: auditLogs.actorRole,
      action: auditLogs.action, summary: auditLogs.summary, changes: auditLogs.changes, ip: auditLogs.ip, schoolName: schools.name,
    })
      .from(auditLogs).leftJoin(schools, eq(schools.id, auditLogs.schoolId))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(300),
  );
  return (
    <>
      <PageHeader title="Platform activity" intro="Activity across all schools. Entries cannot be edited or deleted." />
      <ActivityTable rows={rows} showSchool />
    </>
  );
}
