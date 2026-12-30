"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { notify } from "@/lib/push";
import { parseId } from "@/lib/ids";
import { withContext, one, rows, type Tx } from "@/lib/db";
import { contextOf, requestIp, requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal, zodErrors } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { AUDIENCE_LABELS } from "@/lib/messaging";
import type { FormState } from "./auth";

/** Runs `fn` in the signed-in school's context, words database refusals, and refreshes the pages. */
async function run(me: SchoolUser, fn: (tx: Tx, ip: string | null) => Promise<FormState>): Promise<FormState> {
  if (!(await hasFeature(me, "messaging"))) return { error: "Your school's plan does not include announcements." };
  const ip = await requestIp();
  try {
    const r = await withContext(contextOf(me), (tx) => fn(tx, ip));
    revalidatePath("/announcements", "layout");
    revalidatePath("/dashboard");
    return r;
  } catch (e) {
    return dbRefusal(e);
  }
}

const log = (tx: Tx, me: SchoolUser, ip: string | null, action: string, id: number | null, summary: string, changes?: Record<string, unknown>) =>
  audit(tx, me, { schoolId: me.membership.schoolId, action, entityType: "announcement", entityId: id, summary, changes: changes ?? null, ip });

/** Administrators announce to anyone; class teachers to the parents of their own classes. */
async function sender(): Promise<{ me: SchoolUser; admin: boolean }> {
  const me = await requireSchoolUser();
  const admin = roleCan(me.membership.role, "announcements.publish");
  if (!admin && !roleCan(me.membership.role, "announcements.class")) redirect("/dashboard?denied=1");
  return { me, admin };
}

const schema = z.object({
  title: z.string().trim().min(3, "Give the announcement a title").max(150, "Keep the title under 150 characters"),
  body: z.string().trim().min(3, "Write the message").max(5000, "Keep the message under 5,000 characters"),
  audience: z.enum(["everyone", "all_parents", "all_staff", "classes", "students"], { message: "Choose who it is for" }),
});

const ids = (form: FormData, name: string) =>
  [...new Set(form.getAll(name).map((v) => parseId(String(v))).filter((v): v is number => v !== null))];

/** Saves a draft (new or edited). Nothing is sent until it is published. */
export async function saveAnnouncement(_: FormState, form: FormData): Promise<FormState> {
  const { me, admin } = await sender();
  const p = schema.safeParse({
    title: form.get("title"), body: form.get("body"),
    audience: admin ? form.get("audience") : "classes",
  });
  if (!p.success) return zodErrors(p.error.issues);
  const channels = ["in_app", ...["email", "sms", "whatsapp"].filter((c) => form.get(`ch_${c}`) === "on")];
  const arms = p.data.audience === "classes" ? ids(form, "arm") : [];
  const students = p.data.audience === "students" ? ids(form, "student") : [];
  if (p.data.audience === "classes" && !arms.length) return { fieldErrors: { arm: "Tick at least one class" } };
  if (p.data.audience === "students" && !students.length) return { fieldErrors: { student: "Choose at least one student" } };
  const id = parseId(form.get("id"));
  let savedId: number | null = null;

  const r = await run(me, async (tx, ip) => {
    if (!admin) {
      const mine = (await rows<{ id: number }>(tx, sql`select unnest(app.my_class_arm_ids()) as id`)).map((x) => Number(x.id));
      if (arms.some((a) => !mine.includes(a)))
        return { error: "You can only send announcements to the parents of the classes you are class teacher of." };
    }
    if (id) {
      const u = await one<{ id: number }>(tx, sql`
        update announcements set title = ${p.data.title}, body = ${p.data.body}, audience = ${p.data.audience}, channels = string_to_array(${channels.join(",")}, ',')
        where id = ${id} and status = 'draft' returning id`);
      if (!u) return { error: "This draft was not found, or it has already been published." };
      await tx.execute(sql`delete from announcement_targets where announcement_id = ${id}`);
      savedId = id;
    } else {
      const ins = await one<{ id: number }>(tx, sql`
        insert into announcements(school_id, title, body, audience, channels, created_by, created_by_name)
        values (${me.membership.schoolId}, ${p.data.title}, ${p.data.body}, ${p.data.audience}, string_to_array(${channels.join(",")}, ','), ${me.userId}, ${me.fullName})
        returning id`);
      savedId = ins!.id;
    }
    for (const a of arms)
      await tx.execute(sql`insert into announcement_targets(school_id, announcement_id, class_arm_id) values (${me.membership.schoolId}, ${savedId}, ${a})`);
    for (const s of students)
      await tx.execute(sql`insert into announcement_targets(school_id, announcement_id, student_id) values (${me.membership.schoolId}, ${savedId}, ${s})`);
    await log(tx, me, ip, id ? "announcement.draft_updated" : "announcement.draft_created", savedId,
      `${id ? "Updated" : "Drafted"} announcement "${p.data.title}" for ${AUDIENCE_LABELS[p.data.audience].toLowerCase()}`,
      { channels, arms, students });
    return { ok: "Saved." };
  });
  if (r?.ok && savedId) redirect(`/announcements/${savedId}?done=saved`);
  return r;
}

/** Publishes a draft: works out who receives it, notifies them in the app, and records outside deliveries honestly. */
export async function publishAnnouncement(_: FormState, form: FormData): Promise<FormState> {
  const { me } = await sender();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Announcement not found." };
  let q = "";
  let pushed: { title: string; body: string } | null = null;
  const r = await run(me, async (tx, ip) => {
    const x = await one<{ recipients: number; not_configured: number; no_address: number }>(tx, sql`
      select * from app.publish_announcement(${id})`);
    const a = await one<{ title: string; body: string }>(tx, sql`select title, body from announcements where id = ${id}`);
    pushed = { title: a!.title, body: a!.body };
    await log(tx, me, ip, "announcement.published", id,
      `Published announcement "${a!.title}" to ${x!.recipients} ${x!.recipients === 1 ? "person" : "people"}`, x as Record<string, unknown>);
    q = `r=${x!.recipients}&nc=${x!.not_configured}&na=${x!.no_address}`;
    return { ok: "Published." };
  });
  if (r?.ok) {
    const m = pushed as { title: string; body: string } | null;
    if (m) notify(me, "announcement", id, { id: String(id), title: m.title, body: m.body });
    redirect(`/announcements/${id}?done=published&${q}`);
  }
  return r;
}

/** Withdraws a published announcement: recipients no longer see it; the record stays. */
export async function withdrawAnnouncement(_: FormState, form: FormData): Promise<FormState> {
  // Senders, and bursars for their own fee reminders (the database checks which).
  const me = await requireSchoolUser();
  const r0 = me.membership.role;
  if (!roleCan(r0, "announcements.publish") && !roleCan(r0, "announcements.class") && !roleCan(r0, "finance.remind")) redirect("/dashboard?denied=1");
  const id = parseId(form.get("id"));
  const reason = String(form.get("reason") ?? "").trim().slice(0, 300);
  if (!id) return { error: "Announcement not found." };
  if (reason.length < 3) return { fieldErrors: { reason: "Say why it is being withdrawn" } };
  const r = await run(me, async (tx, ip) => {
    await tx.execute(sql`select app.withdraw_announcement(${id}, ${reason})`);
    const a = await one<{ title: string }>(tx, sql`select title from announcements where id = ${id}`);
    await log(tx, me, ip, "announcement.withdrawn", id, `Withdrew announcement "${a!.title}": ${reason}`);
    return { ok: "Withdrawn." };
  });
  if (r?.ok) redirect(`/announcements/${id}?done=withdrawn`);
  return r;
}

/** Deletes a draft (published announcements cannot be deleted). */
export async function deleteDraft(_: FormState, form: FormData): Promise<FormState> {
  const { me } = await sender();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Announcement not found." };
  const r = await run(me, async (tx, ip) => {
    const a = await one<{ title: string }>(tx, sql`delete from announcements where id = ${id} and status = 'draft' returning title`);
    if (!a) return { error: "This draft was not found, or it has already been published." };
    await log(tx, me, ip, "announcement.draft_deleted", id, `Deleted draft announcement "${a.title}"`);
    return { ok: "Deleted." };
  });
  if (r?.ok) redirect(`/announcements/sent?done=deleted`);
  return r;
}

/** Marks every announcement the signed-in person received as read. */
export async function markAllRead(_: FormState, form: FormData): Promise<FormState> {
  void form;
  const me = await requireSchoolUser("announcements.view");
  return run(me, async (tx) => {
    const x = await rows<{ id: number }>(tx, sql`
      update announcement_recipients set read_at = now()
      where user_id = ${me.userId} and read_at is null returning id`);
    return { ok: x.length ? `Marked ${x.length} as read.` : "Nothing unread." };
  });
}
