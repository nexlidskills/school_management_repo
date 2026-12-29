/**
 * Phase 5 demo data: announcements.
 *
 * Greenfield:
 *   - "Second term resumes" to everyone (in-app and SMS). No SMS provider is
 *     connected, so every SMS delivery is recorded as "not configured", and
 *     Mrs. Bello (no phone number) as "no phone number";
 *   - a PTA meeting notice to all parents (in-app and email);
 *   - a JSS 1 A excursion notice from Mrs. Ngozi Okafor, the class teacher;
 *   - a staff meeting notice to all staff;
 *   - a draft end-of-term party notice that has not been sent.
 *   Some notices are already read.
 *
 * Crestview has no announcements feature (Starter plan), so it gets none.
 *
 * Runs as the owner inside seed.ts's transaction but publishes through the
 * same database functions as the app, signed in as the author.
 */
import type { Client } from "pg";
import { demo } from "./demo-config";

async function as(c: Client, userId: number, school: number) {
  await c.query("select set_config('app.user_id', $1, false), set_config('app.school_id', $2, false)", [String(userId), String(school)]);
}

type Draft = {
  author: number; title: string; body: string; audience: string; channels: string[];
  arms?: number[]; publish?: string; readBy?: number[];
};

export async function seedMessaging(c: Client, gms: number, userIds: Map<string, number>) {
  const u = (email: string) => {
    const id = userIds.get(email);
    if (!id) throw new Error(`No demo user ${email}`);
    return id;
  };
  const principal = u("principal@greenfield.example");
  const ngozi = u("ngozi.okafor@greenfield.example");
  const eze = u("eze.family@example.com");
  const tunde = u("tunde.bakare@greenfield.example");
  const bursar = u("bursar@greenfield.example");

  const arm = async (label: string) => {
    const r = await c.query<{ id: number }>(
      `select a.id from class_arms a join classes cl on cl.id = a.class_id
       where a.school_id = $1 and cl.name || ' ' || a.name = $2`, [gms, label]);
    if (!r.rows[0]) throw new Error(`No arm ${label}`);
    return Number(r.rows[0].id);
  };
  const jss1a = await arm("JSS 1 A");

  const items: Draft[] = [
    {
      author: principal, audience: "everyone", channels: ["in_app", "sms"], publish: "2026-12-11 10:15+01",
      title: "Second term resumes on Monday 11 January 2027",
      body: "Dear parents and staff,\n\nFirst term ends on Friday 18 December 2026. The school will resume for the second term on Monday 11 January 2027. Boarders return on Sunday 10 January between 2 pm and 6 pm.\n\nSecond-term bills will be shared before resumption. " + (demo.profile === "islamic" ? "We wish you all a restful holiday." : "We wish you all a happy Christmas and a prosperous New Year.") + "\n\n" + demo.principalName + "\nPrincipal",
      readBy: [eze, tunde, bursar],
    },
    {
      author: principal, audience: "all_parents", channels: ["in_app", "email"], publish: "2026-12-02 08:40+01",
      title: "PTA general meeting, Saturday 12 December",
      body: "The Parent-Teacher Association will hold its last general meeting of the term on Saturday 12 December 2026 at 10 am in the school hall.\n\nAgenda: the new school bus route, the end-of-year concert and the 2027 PTA levy. All parents are encouraged to attend.",
      readBy: [eze],
    },
    {
      author: ngozi, audience: "classes", channels: ["in_app", "email"], arms: [jss1a], publish: "2026-12-07 14:05+01",
      title: "JSS 1 A excursion to the National Museum",
      body: "JSS 1 A will visit the National Museum, Onikan, on Wednesday 16 December 2026. The bus leaves school at 8:30 am and returns by 2 pm.\n\nPlease send ₦3,500 for the trip and a packed lunch. Students should wear their house wear.\n\nMrs. Ngozi Okafor\nClass teacher, JSS 1 A",
    },
    {
      author: principal, audience: "all_staff", channels: ["in_app"], publish: "2026-12-14 16:30+01",
      title: "Staff meeting: end-of-term review",
      body: "All teaching and non-teaching staff should attend the end-of-term review meeting on Thursday 17 December 2026 at 2 pm in the staff room. Class teachers should bring their class attendance summaries.",
      readBy: [ngozi],
    },
    demo.profile === "islamic" ? {
      author: principal, audience: "all_parents", channels: ["in_app", "sms"],
      title: "Inter-house Qur'an recitation competition",
      body: "Our inter-house Qur'an recitation competition (Musabaqah) holds on Thursday 17 December at 10 am in the school hall. Parents are welcome to attend.\n\nPupils from Primary 1 to SS 3 will recite, and the winners will be announced at the end-of-term assembly.",
    } : {
      author: principal, audience: "all_parents", channels: ["in_app", "sms"],
      title: "End-of-year party for nursery pupils",
      body: "Nursery pupils will have their end-of-year party on Friday 18 December. Pupils may come in party clothes.",
    },
  ];

  for (const d of items) {
    await as(c, d.author, gms);
    const name = (await c.query<{ n: string }>("select full_name n from users where id = $1", [d.author])).rows[0].n;
    const { rows } = await c.query<{ id: number }>(
      `insert into announcements(school_id, title, body, audience, channels, created_by, created_by_name, created_at)
       values ($1,$2,$3,$4,$5,$6,$7, coalesce($8::timestamptz - interval '20 minutes', now())) returning id`,
      [gms, d.title, d.body, d.audience, d.channels, d.author, name, d.publish ?? null]);
    const id = Number(rows[0].id);
    for (const a of d.arms ?? [])
      await c.query("insert into announcement_targets(school_id, announcement_id, class_arm_id) values ($1,$2,$3)", [gms, id, a]);
    if (!d.publish) continue;
    await c.query("select * from app.publish_announcement($1)", [id]);

    // Backdate to when it was sent (the guard is off only for this).
    await c.query("alter table announcements disable trigger announcements_guard");
    await c.query("update announcements set published_at = $2, created_at = $2::timestamptz - interval '20 minutes' where id = $1", [id, d.publish]);
    await c.query("alter table announcements enable trigger announcements_guard");
    await c.query("update notification_deliveries set created_at = $2, updated_at = $2 where announcement_id = $1", [id, d.publish]);
    for (const r of d.readBy ?? [])
      await c.query(
        "update announcement_recipients set read_at = $3::timestamptz + interval '3 hours' where announcement_id = $1 and user_id = $2",
        [id, r, d.publish]);
  }
  await c.query("select set_config('app.user_id', '', false), set_config('app.school_id', '', false)");
}
