import "server-only";
import { after } from "next/server";
import webpush from "web-push";
import { sql } from "drizzle-orm";
import { withContext, rows } from "@/lib/db";
import { contextOf, type SchoolUser } from "@/lib/auth/session";
import { pushMessage, safePath, type PushKind, type PushMessage } from "@/lib/push-messages";

/** The public half of the server's push key, given to phones when they turn notifications on. */
export function pushPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY?.trim() || null;
}

/** Push needs a key pair in the server's environment (VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY). */
export function pushConfigured(): boolean {
  return !!(pushPublicKey() && process.env.VAPID_PRIVATE_KEY?.trim());
}

let ready = false;
function setup() {
  if (ready) return;
  const site = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const subject = process.env.VAPID_SUBJECT?.trim() || (site ? `https://${site}` : "mailto:noreply@example.com");
  webpush.setVapidDetails(subject, pushPublicKey()!, process.env.VAPID_PRIVATE_KEY!.trim());
  ready = true;
}

type Target = { endpoint: string; p256dh: string; auth: string; detail: string };

/** Sends one message to each phone; addresses the push service says are gone are removed. */
export async function deliver(me: SchoolUser, targets: Target[], build: (detail: string) => PushMessage): Promise<number> {
  if (!pushConfigured() || !targets.length) return 0;
  setup();
  const gone: string[] = [];
  const ok: string[] = [];
  await Promise.all(targets.map(async (t) => {
    const m = build(t.detail);
    const payload = JSON.stringify({ title: m.title, body: m.body, url: safePath(m.url), tag: m.tag });
    try {
      await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, payload,
        { TTL: 60 * 60 * 24, urgency: "normal", timeout: 8000 });
      ok.push(t.endpoint);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) gone.push(t.endpoint);
      else console.error("push failed", code ?? (e as Error).message);
    }
  }));
  if (gone.length || ok.length) {
    await withContext(contextOf(me), async (tx) => {
      for (const g of gone) await tx.execute(sql`select app.push_forget(${g})`);
      if (ok.length) await tx.execute(sql`select app.push_used(array(select jsonb_array_elements_text(${JSON.stringify(ok)}::jsonb)))`);
    });
  }
  return ok.length;
}

/**
 * Tells the people concerned about something that was just saved, on their
 * phones. Runs after the response has been sent, so it never slows the page
 * or undoes the save; a phone that misses it still sees everything in Termly.
 */
export function notify(me: SchoolUser, kind: PushKind, ref: number, x: Record<string, string>, students: number[] = []) {
  if (!pushConfigured()) return;
  after(async () => {
    try {
      const targets = await withContext(contextOf(me), (tx) => rows<Target>(tx, sql`
        select endpoint, p256dh, auth, detail from app.push_targets(${kind}, ${ref},
          array(select (jsonb_array_elements_text(${JSON.stringify(students)}::jsonb))::bigint))`));
      await deliver(me, targets, (detail) => pushMessage(kind, x, detail));
    } catch (e) {
      console.error("push notify failed", (e as Error).message);
    }
  });
}
