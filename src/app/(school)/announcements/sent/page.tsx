import type { Metadata } from "next";
import Link from "next/link";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { roleCan } from "@/lib/permissions";
import { AUDIENCE_LABELS, sentList } from "@/lib/messaging";
import { Empty, Notice, PageHeader, Section, formatDateTime } from "@/components/ui";
import { AnnTabs, StatusChip, canSend, ownSentUser } from "../ui";

export const metadata: Metadata = { title: "Sent announcements" };

export default async function SentPage({ searchParams }: PageProps<"/announcements/sent">) {
  const me = await ownSentUser();
  const reminders = !canSend(me.membership.role);
  const admin = roleCan(me.membership.role, "announcements.publish");
  const sp = await searchParams;
  const list = await withContext(contextOf(me), (tx) => sentList(tx, !admin));

  return (
    <>
      <PageHeader title={admin ? "Sent announcements and drafts" : reminders ? "My fee reminders" : "My announcements"}
        intro={admin
          ? "Every announcement of the school, who it went to and how many have read it."
          : reminders ? "Fee reminders you sent to the parents of pupils who owe, and how many have read them. Send a new one from Reports → Outstanding fees (debtors)."
          : "Announcements you wrote for the parents of your classes."} />
      <AnnTabs current="/announcements/sent" role={me.membership.role} />
      {sp.done === "deleted" ? <Notice tone="ok">Draft deleted.</Notice> : null}

      <Section title={`${list.length} announcement${list.length === 1 ? "" : "s"}`}>
        {list.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr><th>Announcement</th><th>For</th><th className="hidden md:table-cell">By</th><th>Status</th><th className="text-right">Read</th></tr>
              </thead>
              <tbody>
                {list.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link href={`/announcements/${a.id}`} className="font-semibold underline">{a.title}</Link>
                      <span className="block text-sm text-muted">{a.published_at ? formatDateTime(a.published_at) : `Drafted ${formatDateTime(a.created_at)}`}</span>
                    </td>
                    <td className="text-sm">{a.targets ?? AUDIENCE_LABELS[a.audience]}</td>
                    <td className="hidden text-sm md:table-cell">{a.created_by_name}</td>
                    <td><StatusChip status={a.status} /></td>
                    <td className="text-right tabular-nums">{a.status === "draft" ? "—" : `${a.read} of ${a.recipients}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No announcements yet. <Link href="/announcements/new" className="text-teal underline">Write one</Link>.</Empty>}
      </Section>
    </>
  );
}
