import type { Tx } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import type { CurrentUser } from "@/lib/auth/session";
import { ROLE_LABELS } from "@/lib/permissions";

/**
 * Writes one activity-log entry inside the same transaction as the change it
 * describes, so the change and its record succeed or fail together.
 */
export async function audit(
  tx: Tx,
  actor: CurrentUser,
  entry: {
    schoolId: number | null;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    summary: string;
    changes?: Record<string, unknown> | null;
    ip?: string | null;
  },
) {
  await tx.insert(auditLogs).values({
    schoolId: entry.schoolId,
    actorUserId: actor.userId,
    actorName: actor.fullName,
    actorRole: actor.membership ? ROLE_LABELS[actor.membership.role] : actor.isPlatformAdmin ? "Platform administrator" : "",
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId == null ? null : String(entry.entityId),
    summary: entry.summary,
    changes: entry.changes ?? null,
    ip: entry.ip ?? null,
  });
}
