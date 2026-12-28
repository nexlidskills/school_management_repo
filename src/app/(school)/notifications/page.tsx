import type { Metadata } from "next";
import { sql } from "drizzle-orm";
import { contextOf, requireSchoolUser } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { pushConfigured, pushPublicKey } from "@/lib/push";
import { Empty, Notice, PageHeader, Section, formatDateTime } from "@/components/ui";
import { PushCard } from "@/components/push-card";

export const metadata: Metadata = { title: "Phone notifications" };

const WHAT: Record<string, string[]> = {
  parent: [
    "Your child is marked absent",
    "A payment is recorded for your child",
    "Your child's report card is published",
    "The school or the class teacher sends an announcement",
  ],
  teacher: [
    "Your class list is approved or sent back",
    "Your class results or score sheets are sent back to you",
    "The school sends an announcement to staff",
  ],
  bursar: ["A class teacher sends a class list for approval", "The school sends an announcement to staff"],
  school_admin: [
    "Class results are submitted for your approval",
    "A class teacher sends a class list for approval",
    "The school sends an announcement to staff",
  ],
};

export default async function NotificationsPage() {
  const me = await requireSchoolUser();
  const phones = await withContext(contextOf(me), (tx) => rows<{ id: number; device: string; created_at: string; last_used_at: string | null }>(tx, sql`
    select id, device, created_at, last_used_at from push_subscriptions order by created_at desc`));
  return (
    <>
      <PageHeader title="Phone notifications"
        intro="Termly can tell you on your phone when something happens, even when the app is closed. It is free: no SMS is sent." />
      {!pushConfigured() ? (
        <Notice tone="warn">Phone notifications are not set up on this Termly server yet. The Termly team needs to add the notification keys.</Notice>
      ) : (
        <PushCard publicKey={pushPublicKey()} />
      )}
      <Section title="You will be told when">
        <ul className="list-disc pl-5 text-sm leading-7">
          {(WHAT[me.membership.role] ?? []).map((w) => <li key={w}>{w}</li>)}
        </ul>
        <p className="mt-3 text-sm text-muted">
          Turn it on separately on each phone you use. Notifications can show on the lock screen; on a shared phone, turn them off when you hand it over.
        </p>
      </Section>
      <Section title="Your phones with notifications on">
        {phones.length ? (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-muted"><th className="py-2">Device</th><th>Turned on</th><th>Last notification</th></tr></thead>
            <tbody>
              {phones.map((p) => (
                <tr key={p.id} className="border-t border-rule">
                  <td className="py-2">{p.device || "Phone"}</td><td>{formatDateTime(p.created_at)}</td><td>{p.last_used_at ? formatDateTime(p.last_used_at) : "None yet"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>None yet.</Empty>}
      </Section>
    </>
  );
}
