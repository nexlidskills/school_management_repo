import { requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { requireFeature } from "@/lib/guards";
import { roleCan, type SchoolRole } from "@/lib/permissions";
import { redirect } from "next/navigation";
import { Tabs } from "@/components/ui";
import { DELIVERY_LABELS } from "@/lib/messaging";

/** Anyone in the school (they see only announcements addressed to them), on a plan with announcements. */
export async function announcementsUser(): Promise<SchoolUser> {
  const me = await requireSchoolUser("announcements.view");
  await requireFeature(me, "messaging");
  return me;
}

/** Administrators, or teachers sending to their own classes. */
export function canSend(role: SchoolRole) {
  return roleCan(role, "announcements.publish") || roleCan(role, "announcements.class");
}

/** Anyone who sends something: announcements, or (the bursar) fee reminders to parents who owe. */
export function canSendOwn(role: SchoolRole) {
  return canSend(role) || roleCan(role, "finance.remind");
}

export async function ownSentUser(): Promise<SchoolUser> {
  const me = await announcementsUser();
  if (!canSendOwn(me.membership.role)) redirect("/announcements");
  return me;
}

export async function senderUser(): Promise<SchoolUser> {
  const me = await announcementsUser();
  if (!canSend(me.membership.role)) redirect("/announcements");
  return me;
}

export function AnnTabs({ current, role, unread }: { current: string; role: SchoolRole; unread?: number }) {
  const items = [{ href: "/announcements", label: unread ? `Inbox (${unread} unread)` : "Inbox" }];
  if (canSend(role)) {
    items.push({ href: "/announcements/sent", label: roleCan(role, "announcements.publish") ? "Sent and drafts" : "My announcements" });
    items.push({ href: "/announcements/new", label: "New announcement" });
  } else if (canSendOwn(role)) {
    items.push({ href: "/announcements/sent", label: "My fee reminders" });
  }
  return <Tabs current={current} items={items} />;
}

export function StatusChip({ status }: { status: string }) {
  if (status === "draft") return <span className="chip chip-wait">Draft, not sent</span>;
  if (status === "withdrawn") return <span className="chip chip-bad">Withdrawn</span>;
  return <span className="chip chip-ok">Published</span>;
}

export function DeliveryChip({ status }: { status: string }) {
  const d = DELIVERY_LABELS[status] ?? { label: status, chip: "" };
  return <span className={`chip ${d.chip}`}>{d.label}</span>;
}

/** Keeps line breaks of a plain-text message. */
export function Body({ text }: { text: string }) {
  return <div className="max-w-prose whitespace-pre-line break-words leading-relaxed">{text}</div>;
}
