"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { notify } from "@/lib/push";
import { parseId } from "@/lib/ids";
import { withContext, one } from "@/lib/db";
import { contextOf, requestIp, requireSchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal, zodErrors } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { owingStudents } from "@/lib/fee-reminders";
import type { FormState } from "./auth";

const schema = z.object({
  title: z.string().trim().min(3, "Give the reminder a title").max(150, "Keep the title under 150 characters"),
  body: z.string().trim().min(3, "Write the message").max(5000, "Keep the message under 5,000 characters"),
});

/**
 * Sends a fee reminder to the parents of current pupils who still owe. It is
 * an ordinary announcement to those pupils' parents, so it appears in their
 * announcements, goes to their phones if they turned notifications on, and
 * the school sees who has read it. Nothing is sent by SMS or WhatsApp.
 */
export async function sendFeeReminder(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("announcements.publish");
  if (!roleCan(me.membership.role, "finance.view")) redirect("/dashboard?denied=1");
  if (!(await hasFeature(me, "finance")) || !(await hasFeature(me, "messaging")))
    return { error: "Fee reminders need fees and announcements on your school's plan." };
  const p = schema.safeParse({ title: form.get("title"), body: form.get("body") });
  if (!p.success) return zodErrors(p.error.issues);
  const rawTerm = String(form.get("term") ?? "");
  const termId = rawTerm === "all" ? null : parseId(rawTerm);
  if (rawTerm !== "all" && !termId) return { error: "Choose a term." };
  const armId = parseId(form.get("arm"));
  const ip = await requestIp();

  let id = 0; let recipients = 0;
  try {
    const r = await withContext(contextOf(me), async (tx): Promise<FormState> => {
      const arm = armId ? await one<{ label: string }>(tx, sql`
        select c.name || ' ' || a.name as label from class_arms a join classes c on c.id = a.class_id where a.id = ${armId}`) : null;
      if (armId && !arm) return { error: "That class was not found." };
      const owing = await owingStudents(tx, termId, arm?.label ?? null);
      if (!owing.length) return { error: "No current pupil owes for this choice, so there is no one to remind." };
      const a = await one<{ id: number }>(tx, sql`
        insert into announcements(school_id, title, body, audience, channels, created_by, created_by_name)
        values (${me.membership.schoolId}, ${p.data.title}, ${p.data.body}, 'students', array['in_app'], ${me.userId}, ${me.fullName})
        returning id`);
      id = a!.id;
      for (const s of owing)
        await tx.execute(sql`insert into announcement_targets(school_id, announcement_id, student_id) values (${me.membership.schoolId}, ${id}, ${s.id})`);
      const x = await one<{ recipients: number }>(tx, sql`select recipients from app.publish_announcement(${id})`);
      recipients = x!.recipients;
      await audit(tx, me, {
        schoolId: me.membership.schoolId, action: "announcement.fee_reminder", entityType: "announcement", entityId: id,
        summary: `Sent a fee reminder to ${recipients} parent${recipients === 1 ? "" : "s"} of ${owing.length} pupil${owing.length === 1 ? "" : "s"} who owe${arm ? ` (${arm.label})` : ""}`,
        changes: { term: termId ?? "all", arm: arm?.label ?? null, pupils: owing.length, recipients }, ip,
      });
      return { ok: "Sent." };
    });
    if (r?.error || r?.fieldErrors) return r;
  } catch (e) {
    return dbRefusal(e);
  }
  revalidatePath("/announcements", "layout");
  revalidatePath("/dashboard");
  notify(me, "announcement", id, { id: String(id), title: p.data.title, body: p.data.body });
  redirect(`/announcements/${id}?done=published&r=${recipients}&nc=0&na=0`);
}
