import type { Metadata } from "next";
import Link from "next/link";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { inbox } from "@/lib/messaging";
import { ActionForm } from "@/components/action-form";
import { Empty, PageHeader, Section, formatDateTime } from "@/components/ui";
import { markAllRead } from "@/app/actions/messaging";
import { AnnTabs, announcementsUser } from "./ui";

export const metadata: Metadata = { title: "Announcements" };

export default async function InboxPage() {
  const me = await announcementsUser();
  const list = await withContext(contextOf(me), (tx) => inbox(tx));
  const unread = list.filter((a) => !a.read_at).length;

  return (
    <>
      <PageHeader title="Announcements"
        intro={me.membership.role === "parent"
          ? "Notices from the school to you and to your children's classes."
          : "Notices from the school addressed to you."} />
      <AnnTabs current="/announcements" role={me.membership.role} unread={unread} />

      <Section title={unread ? `${unread} unread` : "All read"}
        aside={unread ? <ActionForm action={markAllRead} submit="Mark all as read" inline buttonClass="btn btn-ghost btn-sm" /> : null}>
        {list.length ? (
          <ul className="divide-y divide-rule">
            {list.map((a) => (
              <li key={a.id} className="py-3">
                <Link href={`/announcements/${a.id}`} className="group block">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    {!a.read_at ? <span className="chip chip-wait">New</span> : null}
                    <span className={`underline-offset-2 group-hover:underline ${a.read_at ? "" : "font-bold"}`}>{a.title}</span>
                  </span>
                  <span className="mt-0.5 block text-sm text-muted">
                    {a.published_by_name} · {formatDateTime(a.published_at)}{a.reason && a.reason !== "Staff" ? ` · ${a.reason}` : ""}
                  </span>
                  <span className="mt-1 line-clamp-2 block text-sm">{a.body}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <Empty>No announcements yet.</Empty>}
      </Section>
    </>
  );
}
