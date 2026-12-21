import type { Metadata } from "next";
import { sql } from "drizzle-orm";
import { contextOf } from "@/lib/auth/session";
import { rows, withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { allArms, announcementById, announcementTargets, connectedChannels, myClassArms } from "@/lib/messaging";
import { Notice, PageHeader } from "@/components/ui";
import { AnnTabs, senderUser } from "../ui";
import { ComposeForm, type Draft } from "./compose-form";

export const metadata: Metadata = { title: "New announcement" };

export default async function NewAnnouncementPage({ searchParams }: PageProps<"/announcements/new">) {
  const me = await senderUser();
  const admin = roleCan(me.membership.role, "announcements.publish");
  const editId = parseId((await searchParams).edit);

  const data = await withContext(contextOf(me), async (tx) => {
    const arms = admin ? await allArms(tx) : await myClassArms(tx);
    const students = admin ? await rows<{ id: number; label: string }>(tx, sql`
      select s.id, s.last_name || ', ' || s.first_name || coalesce(' (' || c.name || ' ' || a.name || ')', '') as label
      from students s left join enrollments e on e.student_id = s.id and e.status = 'active'
      left join class_arms a on a.id = e.class_arm_id left join classes c on c.id = a.class_id
      where s.status = 'active' order by s.last_name, s.first_name`) : [];
    const connected = await connectedChannels(tx);
    let draft: Draft | undefined;
    if (editId) {
      const a = await announcementById(tx, editId);
      if (a && a.status === "draft") {
        const t = await announcementTargets(tx, editId);
        draft = {
          id: a.id, title: a.title, body: a.body, audience: a.audience, channels: a.channels,
          arms: t.flatMap((x) => (x.class_arm_id ? [Number(x.class_arm_id)] : [])),
          students: t.flatMap((x) => (x.student_id ? [Number(x.student_id)] : [])),
        };
      }
    }
    return { arms, students, connected, draft };
  });

  return (
    <>
      <PageHeader title={data.draft ? "Edit draft" : "New announcement"}
        intro={admin
          ? "Write the notice and choose who it is for. It is saved as a draft first; nothing is sent until you publish it."
          : "Write a notice for the parents of your classes. It is saved as a draft first; nothing is sent until you publish it."} />
      <AnnTabs current="/announcements/new" role={me.membership.role} />
      {editId && !data.draft ? <Notice tone="warn">That draft was not found or has already been published.</Notice> : null}
      {data.connected.length === 0 ? (
        <Notice>No email, SMS or WhatsApp provider is connected to Termly yet. Announcements reach people in the app; any email, SMS or WhatsApp you tick is recorded as <b>not sent</b> so you can see who still needs to be told another way.</Notice>
      ) : null}
      <div className="max-w-3xl">
        <ComposeForm admin={admin} arms={data.arms} students={data.students} draft={data.draft} connected={data.connected} />
      </div>
    </>
  );
}
