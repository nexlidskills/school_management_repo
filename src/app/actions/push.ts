"use server";

import { z } from "zod";
import { sql } from "drizzle-orm";
import { withContext, rows } from "@/lib/db";
import { contextOf, requireSchoolUser } from "@/lib/auth/session";
import { deliver, pushConfigured } from "@/lib/push";

const sub = z.object({
  endpoint: z.string().url().startsWith("https://").max(1000),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(10).max(100) }),
  device: z.string().max(120).optional(),
});

export type PushResult = { ok?: string; error?: string };

/** Turns notifications on for this phone (for the person signed in, in this school). */
export async function savePushSubscription(input: unknown): Promise<PushResult> {
  const me = await requireSchoolUser();
  if (!pushConfigured()) return { error: "Phone notifications are not set up on this Termly server yet." };
  const p = sub.safeParse(input);
  if (!p.success) return { error: "This phone gave an address Termly cannot use. Try again." };
  await withContext(contextOf(me), (tx) => tx.execute(sql`
    insert into push_subscriptions(school_id, user_id, endpoint, p256dh, auth, device)
    values (${me.membership.schoolId}, ${me.userId}, ${p.data.endpoint}, ${p.data.keys.p256dh}, ${p.data.keys.auth}, ${p.data.device ?? ""})
    on conflict (school_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device
    where push_subscriptions.user_id = ${me.userId}`));
  return { ok: "Notifications are on for this phone." };
}

/** Turns notifications off for this phone. */
export async function removePushSubscription(endpoint: unknown): Promise<PushResult> {
  const me = await requireSchoolUser();
  if (typeof endpoint !== "string" || endpoint.length > 1000) return { error: "Unknown phone." };
  await withContext(contextOf(me), (tx) => tx.execute(sql`delete from push_subscriptions where endpoint = ${endpoint}`));
  return { ok: "Notifications are off for this phone." };
}

/** Sends a test notification to the signed-in person's own phones. */
export async function sendTestPush(): Promise<PushResult> {
  const me = await requireSchoolUser();
  if (!pushConfigured()) return { error: "Phone notifications are not set up on this Termly server yet." };
  const mine = await withContext(contextOf(me), (tx) => rows<{ endpoint: string; p256dh: string; auth: string; detail: string }>(tx, sql`
    select endpoint, p256dh, auth, '' as detail from push_subscriptions`));
  if (!mine.length) return { error: "Turn notifications on first." };
  const n = await deliver(me, mine, () => ({
    title: "Termly notifications work", body: `This is how ${me.membership.schoolName} will reach you.`, url: "/dashboard", tag: "test",
  }));
  return n ? { ok: `Test sent to ${n} ${n === 1 ? "phone" : "phones"}. It should appear in a few seconds.` }
    : { error: "The test could not be delivered. Turn notifications off and on again on this phone." };
}
