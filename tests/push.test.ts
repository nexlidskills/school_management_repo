import { describe, expect, it } from "vitest";
import type { Client } from "pg";
import { asApp, attempt, lookup } from "./helpers";
import { createECDH, randomBytes } from "node:crypto";
import webpush from "web-push";
import { names, pushMessage, safePath } from "@/lib/push-messages";

const as = (c: Client, user: number, school: number) =>
  c.query("select set_config('app.user_id', $1, true), set_config('app.school_id', $2, true)", [String(user), String(school)]);
const subscribe = (c: Client, school: number, user: number, tag: string) => attempt(c,
  "insert into push_subscriptions(school_id, user_id, endpoint, p256dh, auth) values ($1, $2, $3, repeat('k', 40), repeat('a', 16))",
  [school, user, `https://push.example.com/send/${tag}`]);

describe("phone notifications", () => {
  it("each person manages only their own phones", async () => {
    const { schools: S, users: U } = await lookup();
    await asApp(U["eze.family@example.com"], S.GMS, async (c) => {
      expect(await subscribe(c, S.GMS, U["eze.family@example.com"], "eze")).toBeNull();
      // Not for someone else, and not in another school.
      expect((await subscribe(c, S.GMS, U["bursar@greenfield.example"], "x"))?.code).toBe("42501");
      const other = Number(Object.values(S).find((id) => id !== S.GMS));
      expect((await subscribe(c, other, U["eze.family@example.com"], "y"))?.code).toBe("42501");
      // A parent cannot look up other people's phones.
      expect((await c.query("select * from app.push_targets('payment', 1)")).rowCount).toBe(0);
      // A plain address is refused.
      expect((await attempt(c, "insert into push_subscriptions(school_id, user_id, endpoint, p256dh, auth) values ($1, $2, 'http://evil.example/x', repeat('k', 40), repeat('a', 16))",
        [S.GMS, U["eze.family@example.com"]]))?.code).toBe("23514");
      await as(c, U["bursar@greenfield.example"], S.GMS);
      expect((await c.query("select * from push_subscriptions")).rowCount).toBe(0);
    });
  });

  it("parents of a child newly marked absent are told, with the child's name; nobody else", async () => {
    const { schools: S, users: U } = await lookup();
    const parent = U["eze.family@example.com"];
    const teacher = U["tunde.bakare@greenfield.example"];
    await asApp(parent, S.GMS, async (c) => {
      await subscribe(c, S.GMS, parent, "eze");
      await as(c, U["bursar@greenfield.example"], S.GMS);
      await subscribe(c, S.GMS, U["bursar@greenfield.example"], "bursar");
      await as(c, teacher, S.GMS);
      await subscribe(c, S.GMS, teacher, "tunde");
      const rec = (await c.query(`
        select ar.register_id, ar.student_id, s.first_name from attendance_records ar
        join students s on s.id = ar.student_id
        join student_guardians sg on sg.student_id = s.id join guardians g on g.id = sg.guardian_id
        where g.user_id = $1 limit 1`, [parent])).rows[0];
      expect(rec).toBeTruthy();
      await c.query("update attendance_records set status = 'absent' where register_id = $1 and student_id = $2", [rec.register_id, rec.student_id]);
      const t = (await c.query("select user_id, endpoint, detail from app.push_targets('absent', $1, array[$2]::bigint[])", [rec.register_id, rec.student_id])).rows;
      expect(t.map((x) => Number(x.user_id))).toEqual([parent]);
      expect(t[0].detail).toContain(rec.first_name);
      // A child not in the list (already absent before) is not repeated.
      expect((await c.query("select * from app.push_targets('absent', $1, '{}')", [rec.register_id])).rowCount).toBe(0);
      // Announcements to staff reach the bursar, never the sender.
      const staffAnn = (await c.query(`select a.id from announcements a join announcement_recipients r on r.announcement_id = a.id
        where a.status = 'published' and r.user_id = $1 limit 1`, [U["bursar@greenfield.example"]])).rows[0];
      if (staffAnn) {
        const who = (await c.query("select user_id from app.push_targets('announcement', $1)", [staffAnn.id])).rows.map((x) => Number(x.user_id));
        expect(who).toContain(U["bursar@greenfield.example"]);
        expect(who).not.toContain(teacher);
      }
    });
  });

  it("words each notification plainly and only opens pages inside Termly", () => {
    expect(names("Ada")).toBe("Ada");
    expect(names("Ada, Obi, Chi")).toBe("Ada, Obi and Chi");
    expect(pushMessage("absent", { date: "18 Dec 2026" }, "Ada, Obi").body).toBe("Ada and Obi were marked absent on 18 Dec 2026. Please contact the school if this is unexpected.");
    expect(pushMessage("report_cards", { id: "3", term: "First term, 2026/2027" }, "Ada").body).toBe("Ada's First term, 2026/2027 report card is ready to view.");
    expect(pushMessage("announcement", { id: "9", title: "x".repeat(80), body: "Hi" }).title.length).toBeLessThanOrEqual(60);
    expect(safePath("/results/class/4")).toBe("/results/class/4");
    expect(safePath("https://evil.example")).toBe("/dashboard");
    expect(safePath("//evil.example")).toBe("/dashboard");
  });

  it("encrypts and signs a message the way phones' push services expect", () => {
    const vapid = webpush.generateVAPIDKeys();
    const phone = createECDH("prime256v1"); phone.generateKeys();
    const req = webpush.generateRequestDetails(
      { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: phone.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } },
      JSON.stringify(pushMessage("payment", { amount: "₦50,000.00", receipt: "RCT/1" })),
      { vapidDetails: { subject: "mailto:noreply@example.com", publicKey: vapid.publicKey, privateKey: vapid.privateKey }, TTL: 86400 },
    );
    expect(req.endpoint).toBe("https://fcm.googleapis.com/fcm/send/abc");
    expect(req.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(String(req.headers.Authorization)).toMatch(/^vapid t=.+, k=/);
    expect((req.body as Buffer).length).toBeGreaterThan(100);
  });
});
