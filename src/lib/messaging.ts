import "server-only";
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "@/lib/db";

// ============================================================================
// Labels
// ============================================================================
export const AUDIENCE_LABELS: Record<string, string> = {
  everyone: "Everyone (parents and staff)",
  all_parents: "All parents",
  all_staff: "All staff",
  classes: "Parents of chosen classes",
  students: "Parents of chosen students",
};

export const CHANNEL_LABELS: Record<string, string> = {
  in_app: "In the app",
  email: "Email",
  sms: "SMS",
  whatsapp: "WhatsApp",
};

/** What each delivery status means, worded for the school. */
export const DELIVERY_LABELS: Record<string, { label: string; chip: string }> = {
  not_configured: { label: "Not sent: no provider connected", chip: "chip-wait" },
  no_address: { label: "Not sent: no address on record", chip: "" },
  queued: { label: "Waiting to send", chip: "chip-wait" },
  sent: { label: "Sent", chip: "chip-ok" },
  failed: { label: "Failed", chip: "chip-bad" },
};

export const OUTSIDE_CHANNELS = ["email", "sms", "whatsapp"] as const;
export type OutsideChannel = (typeof OUTSIDE_CHANNELS)[number];

// ============================================================================
// Messaging providers
// ----------------------------------------------------------------------------
// Email, SMS (for example Termii) and WhatsApp go out through a provider. None
// is connected yet, so the database records each email/SMS/WhatsApp delivery
// as "not configured" and nothing is ever shown as sent.
//
// To connect one later:
//   1. implement MessagingProvider for it (API keys come from the server's
//      environment, never from the database);
//   2. add a row to messaging_providers for the school and channel, so newly
//      published announcements are queued instead of "not configured";
//   3. run a delivery worker as the owner role that sends queued deliveries
//      and records the provider's message id. The app's database role cannot
//      mark a delivery as sent.
// ============================================================================
export type SendResult = { ok: true; messageId: string } | { ok: false; error: string };

export interface MessagingProvider {
  readonly channel: OutsideChannel;
  readonly name: string;   // e.g. "termii"
  send(to: string, subject: string, body: string): Promise<SendResult>;
}

/** The provider connected for a channel. None is connected yet. */
export function providerFor(channel: OutsideChannel): MessagingProvider | null {
  void channel;
  return null;
}

// ============================================================================
// Queries (all run under Row-Level Security: people only get what is theirs)
// ============================================================================
export type InboxRow = {
  id: number; title: string; body: string; audience: string; published_at: string; published_by_name: string;
  read_at: string | null; reason: string;
};

/** Announcements sent to the signed-in person, newest first. */
export async function inbox(tx: Tx, f: { unreadOnly?: boolean; limit?: number } = {}) {
  return rows<InboxRow>(tx, sql`
    select a.id, a.title, a.body, a.audience, a.published_at, a.published_by_name, r.read_at, r.reason
    from announcement_recipients r join announcements a on a.id = r.announcement_id
    where r.user_id = app.current_user_id() and a.status = 'published'
      ${f.unreadOnly ? sql`and r.read_at is null` : sql``}
    order by a.published_at desc, a.id desc
    limit ${f.limit ?? 200}`);
}

export async function unreadCount(tx: Tx) {
  return (await one<{ n: number }>(tx, sql`
    select count(*)::int n from announcement_recipients r join announcements a on a.id = r.announcement_id
    where r.user_id = app.current_user_id() and r.read_at is null and a.status = 'published'`))?.n ?? 0;
}

export type SentRow = {
  id: number; title: string; audience: string; status: string; created_by_name: string; created_at: string;
  published_at: string | null; recipients: number; read: number; targets: string | null;
};

/** Drafts and sent announcements: every one for administrators, their own for teachers (Row-Level Security). */
export async function sentList(tx: Tx, mineOnly: boolean) {
  return rows<SentRow>(tx, sql`
    select a.id, a.title, a.audience, a.status, a.created_by_name, a.created_at, a.published_at,
           (select count(*)::int from announcement_recipients r where r.announcement_id = a.id) as recipients,
           (select count(*)::int from announcement_recipients r where r.announcement_id = a.id and r.read_at is not null) as read,
           (select string_agg(coalesce(c.name || ' ' || ar.name, s.first_name || ' ' || s.last_name), ', ' order by c.sort_order, ar.name, s.last_name)
              from announcement_targets t left join class_arms ar on ar.id = t.class_arm_id left join classes c on c.id = ar.class_id
              left join students s on s.id = t.student_id where t.announcement_id = a.id) as targets
    from announcements a
    where ${mineOnly ? sql`a.created_by = app.current_user_id()` : sql`true`}
    order by a.status = 'draft' desc, coalesce(a.published_at, a.created_at) desc, a.id desc`);
}

export type AnnouncementRow = {
  id: number; title: string; body: string; audience: string; kind: string; channels: string[]; status: string;
  created_by: number | null; created_by_name: string; created_at: string;
  published_at: string | null; published_by_name: string;
  withdrawn_at: string | null; withdrawn_by_name: string; withdraw_reason: string;
  read_at: string | null; is_recipient: boolean;
};

export async function announcementById(tx: Tx, id: number) {
  return one<AnnouncementRow>(tx, sql`
    select a.id, a.title, a.body, a.audience, a.kind, a.channels, a.status, a.created_by, a.created_by_name, a.created_at,
           a.published_at, a.published_by_name, a.withdrawn_at, a.withdrawn_by_name, a.withdraw_reason,
           r.read_at, r.id is not null as is_recipient
    from announcements a
    left join announcement_recipients r on r.announcement_id = a.id and r.user_id = app.current_user_id()
    where a.id = ${id}`);
}

export type TargetRow = { id: number; class_arm_id: number | null; student_id: number | null; label: string };

export async function announcementTargets(tx: Tx, id: number) {
  return rows<TargetRow>(tx, sql`
    select t.id, t.class_arm_id, t.student_id,
           coalesce(c.name || ' ' || ar.name, s.first_name || ' ' || s.last_name || ' (' || s.admission_no || ')') as label
    from announcement_targets t left join class_arms ar on ar.id = t.class_arm_id left join classes c on c.id = ar.class_id
    left join students s on s.id = t.student_id
    where t.announcement_id = ${id} order by c.sort_order, ar.name, s.last_name`);
}

export type RecipientRow = { id: number; user_id: number; full_name: string; role: string; reason: string; read_at: string | null };

/** Who an announcement went to (administrators and its author only, by Row-Level Security). */
export async function recipients(tx: Tx, id: number) {
  return rows<RecipientRow>(tx, sql`
    select r.id, r.user_id, u.full_name, r.role, r.reason, r.read_at
    from announcement_recipients r join users u on u.id = r.user_id
    where r.announcement_id = ${id} order by r.role = 'parent', u.full_name`);
}

export type DeliveryRow = { recipient_id: number; channel: string; address: string; status: string; provider: string | null; detail: string };

export async function deliveries(tx: Tx, id: number) {
  return rows<DeliveryRow>(tx, sql`
    select recipient_id, channel, address, status, provider, detail
    from notification_deliveries where announcement_id = ${id} order by channel`);
}

/** The arms the signed-in teacher is class teacher of this session. */
export async function myClassArms(tx: Tx) {
  return rows<{ id: number; label: string }>(tx, sql`
    select a.id, c.name || ' ' || a.name as label from class_arms a join classes c on c.id = a.class_id
    where a.id = any (app.my_class_arm_ids()) order by c.sort_order, a.name`);
}

export async function allArms(tx: Tx) {
  return rows<{ id: number; label: string; students: number }>(tx, sql`
    select a.id, c.name || ' ' || a.name as label,
           (select count(*)::int from enrollments e where e.class_arm_id = a.id and e.status = 'active') as students
    from class_arms a join classes c on c.id = a.class_id
    where a.status = 'active' and c.status = 'active' order by c.sort_order, a.name`);
}

/** Channels with a connected provider at the signed-in school (none yet). */
export async function connectedChannels(tx: Tx) {
  return (await rows<{ channel: string }>(tx, sql`select channel from messaging_providers where status = 'active'`)).map((r) => r.channel);
}
