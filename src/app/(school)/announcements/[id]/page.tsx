import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import {
  AUDIENCE_LABELS, CHANNEL_LABELS, DELIVERY_LABELS, announcementById, announcementTargets, deliveries, recipients,
} from "@/lib/messaging";
import { ActionForm } from "@/components/action-form";
import { Field, Notice, PageHeader, Section, formatDateTime } from "@/components/ui";
import { deleteDraft, publishAnnouncement, withdrawAnnouncement } from "@/app/actions/messaging";
import { BackLink } from "../../fees/ui";
import { Body, DeliveryChip, StatusChip, announcementsUser, canSend } from "../ui";

export const metadata: Metadata = { title: "Announcement" };

const ROLE_SHORT: Record<string, string> = { school_admin: "Administrator", bursar: "Bursar", teacher: "Teacher", parent: "Parent" };

export default async function AnnouncementPage({ params, searchParams }: PageProps<"/announcements/[id]">) {
  const me = await announcementsUser();
  const id = parseId((await params).id);
  if (!id) notFound();
  const sp = await searchParams;
  const admin = roleCan(me.membership.role, "announcements.publish");

  const data = await withContext(contextOf(me), async (tx) => {
    const a = await announcementById(tx, id);
    if (!a) return null;
    // Opening it marks it read (only the person's own notification can change).
    if (a.is_recipient && !a.read_at && a.status === "published")
      await tx.execute(sql`update announcement_recipients set read_at = now() where announcement_id = ${id} and user_id = ${me.userId}`);
    const manage = (canSend(me.membership.role) || (a.kind === "fee_reminder" && roleCan(me.membership.role, "finance.remind")))
      && (admin || a.created_by === me.userId);
    return {
      a, manage,
      targets: manage ? await announcementTargets(tx, id) : [],
      people: manage ? await recipients(tx, id) : [],
      sends: manage ? await deliveries(tx, id) : [],
    };
  });
  if (!data) notFound();
  const { a, manage, targets, people, sends } = data;

  const n = (k: string) => Number(sp[k]) || 0;
  const done = ({
    saved: "Draft saved. Check it, then publish it when ready.",
    published: `Published to ${n("r")} ${n("r") === 1 ? "person" : "people"} in the app.` +
      (n("nc") ? ` ${n("nc")} email/SMS/WhatsApp message${n("nc") === 1 ? " was" : "s were"} not sent because no provider is connected.` : "") +
      (n("na") ? ` ${n("na")} could not be sent: no email address or phone number on record.` : ""),
    withdrawn: "Withdrawn. Recipients no longer see it; the record is kept.",
  } as Record<string, string>)[String(sp.done)];

  const outside = a.channels.filter((c) => c !== "in_app");
  const readCount = people.filter((p) => p.read_at).length;

  return (
    <>
      <BackLink href={manage ? "/announcements/sent" : "/announcements"}>{manage ? (canSend(me.membership.role) ? "Sent and drafts" : "My fee reminders") : "Announcements"}</BackLink>
      <PageHeader title={a.title}
        intro={a.published_at
          ? `From ${a.published_by_name} · ${formatDateTime(a.published_at)}`
          : `Draft by ${a.created_by_name} · ${formatDateTime(a.created_at)}`} />
      {done ? <Notice tone={sp.done === "published" && (n("nc") || n("na")) ? "warn" : "ok"}>{done}</Notice> : null}
      {a.status === "withdrawn" ? (
        <Notice tone="warn">Withdrawn by {a.withdrawn_by_name} on {formatDateTime(a.withdrawn_at)}: {a.withdraw_reason}</Notice>
      ) : null}

      <article className="mb-8 rounded-lg border border-rule bg-bg p-5">
        <Body text={a.body} />
      </article>

      {manage ? (
        <>
          <Section title="Details" aside={<StatusChip status={a.status} />}>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
              <dt className="text-muted">For</dt>
              <dd>{AUDIENCE_LABELS[a.audience]}{targets.length ? `: ${targets.map((t) => t.label).join(", ")}` : ""}</dd>
              <dt className="text-muted">Sent by</dt>
              <dd>{a.channels.map((c) => CHANNEL_LABELS[c]).join(", ")}</dd>
              {a.status !== "draft" ? (<><dt className="text-muted">Read in the app</dt><dd>{readCount} of {people.length}</dd></>) : null}
            </dl>
          </Section>

          {a.status === "draft" ? (
            <Section title="Send it">
              <p className="mb-3 text-sm">Publishing works out who receives it now (the parents of current students in the audience, and staff), and notifies them in the app.
                {outside.length ? ` ${outside.map((c) => CHANNEL_LABELS[c]).join(" and ")} cannot go out yet because no provider is connected; each one is recorded as not sent.` : ""}
                {" "}A published announcement cannot be edited, only withdrawn.</p>
              <div className="flex flex-wrap items-start gap-3">
                <ActionForm action={publishAnnouncement} submit="Publish now" inline confirm="Publish this announcement? It cannot be edited afterwards.">
                  <input type="hidden" name="id" value={a.id} />
                </ActionForm>
                <Link href={`/announcements/new?edit=${a.id}`} className="btn btn-ghost">Edit draft</Link>
                <ActionForm action={deleteDraft} submit="Delete draft" inline buttonClass="btn btn-ghost" confirm="Delete this draft?">
                  <input type="hidden" name="id" value={a.id} />
                </ActionForm>
              </div>
            </Section>
          ) : null}

          {a.status !== "draft" ? (
            <Section title={`Recipients (${people.length})`}>
              {outside.length ? (
                <div className="mb-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                  {outside.map((c) => {
                    const mine = sends.filter((s) => s.channel === c);
                    const by = [...new Set(mine.map((s) => s.status))].map((st) => [st, mine.filter((s) => s.status === st).length] as const);
                    return (
                      <p key={c}><b>{CHANNEL_LABELS[c]}:</b>{" "}
                        {by.map(([st, k]) => `${k} ${(DELIVERY_LABELS[st]?.label ?? st).toLowerCase()}`).join(", ") || "none"}
                      </p>
                    );
                  })}
                </div>
              ) : null}
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr><th>Name</th><th className="hidden md:table-cell">Why</th><th>In the app</th>{outside.map((c) => <th key={c}>{CHANNEL_LABELS[c]}</th>)}</tr>
                  </thead>
                  <tbody>
                    {people.map((p) => (
                      <tr key={p.id}>
                        <td>{p.full_name}<span className="block text-xs text-muted">{ROLE_SHORT[p.role] ?? p.role}</span></td>
                        <td className="hidden text-sm md:table-cell">{p.reason}</td>
                        <td className="text-sm">{p.read_at ? <span className="chip chip-ok">Read</span> : <span className="chip">Not read yet</span>}</td>
                        {outside.map((c) => {
                          const d = sends.find((s) => s.recipient_id === p.id && s.channel === c);
                          return (
                            <td key={c} className="text-sm">
                              {d ? <><DeliveryChip status={d.status} />{d.address ? <span className="block text-xs text-muted">{d.address}</span> : null}</> : "—"}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          ) : null}

          {a.status === "published" ? (
            <Section title="Withdraw">
              <p className="mb-3 text-sm text-muted">Withdrawing hides it from recipients (for example if it was sent in error). The record and who read it are kept.</p>
              <ActionForm action={withdrawAnnouncement} submit="Withdraw" buttonClass="btn btn-danger" className="grid max-w-xl gap-3 sm:grid-cols-[1fr_auto]"
                confirm="Withdraw this announcement?">
                <input type="hidden" name="id" value={a.id} />
                <Field label="Reason" name="reason" required placeholder="e.g. Wrong date, a corrected notice follows" />
              </ActionForm>
            </Section>
          ) : null}
        </>
      ) : null}
    </>
  );
}
