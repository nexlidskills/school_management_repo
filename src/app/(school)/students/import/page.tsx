import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { hasFeature, requireFeature } from "@/lib/guards";
import { arms as loadArms, currentSession } from "@/lib/academics-data";
import { aiConfigured } from "@/lib/ai/client";
import { importAccess } from "@/lib/import/access";
import { classLists, pendingClassLists } from "@/lib/import/lists";
import { Chip, Notice, PageHeader, Section, formatDateTime } from "@/components/ui";
import { ImportTool } from "./import-tool";

export const metadata: Metadata = { title: "Import students" };
// Reading a photo with the AI can take up to a minute or two.
export const maxDuration = 120;

export default async function ImportStudentsPage() {
  const acc = await importAccess();
  if (!acc) redirect("/dashboard?denied=1");
  const { me, manager } = acc;
  await requireFeature(me, "academics");
  const data = await withContext(contextOf(me), async (tx) => {
    const session = await currentSession(tx);
    const all = await loadArms(tx, session?.id);
    const mine = new Set(acc.arms.map((a) => a.id));
    return {
      session, arms: all.filter((a) => mine.has(a.id)),
      pending: manager ? await pendingClassLists(tx) : 0,
      lists: manager ? [] : (await classLists(tx)).filter((l) => l.submitted_by === me.userId).slice(0, 10),
    };
  });
  const aiFeature = await hasFeature(me, "ai_assist");
  const ai = aiFeature && aiConfigured();
  const aiNote = aiFeature && !ai ? "Reading photos uses the AI assistant, which is not connected yet. Please ask Termly support."
    : !aiFeature ? "Reading photos of registers needs the AI assistant add-on. Ask Termly to switch it on for your school." : null;

  return (
    <>
      <PageHeader title={manager ? "Import students" : "Send your class list"}
        intro={manager
          ? <>Bring in old class lists from {ai ? "Excel, CSV or photos of the register" : "Excel or CSV"}. You check and correct every row before anything is saved. <Link href="/students" className="text-teal underline">Back to students</Link></>
          : <>Upload your class list from {ai ? "Excel, CSV or a photo of the register" : "Excel or CSV"}, correct it, and send it to the office. The principal, a school administrator or the bursar approves it, and then your pupils are added.</>}
        actions={manager ? <Link href="/students/import/lists" className="btn btn-ghost">Class lists from teachers{data.pending ? ` (${data.pending} waiting)` : ""}</Link> : undefined} />
      {manager && data.pending ? (
        <Notice tone="warn">{data.pending} class list{data.pending === 1 ? " is" : "s are"} waiting for approval. <Link href="/students/import/lists" className="font-bold underline">Review</Link></Notice>
      ) : null}
      {!data.session ? (
        <Notice tone="warn">{manager ? "Set the current term first (Classes and subjects → Sessions and terms). Students are imported into the current session." : "The school has not set the current term yet. Ask the school administrator."}</Notice>
      ) : !data.arms.length ? (
        <Notice tone="warn">{manager ? "Create the classes first (Classes and subjects). Each imported student goes into a class." : "You are not the class teacher of a class this session."}</Notice>
      ) : (
        <ImportTool mode={manager ? "import" : "submit"}
          arms={data.arms.map((a) => ({ id: a.id, label: a.label, students: a.students }))}
          session={data.session.name} ai={ai} aiNote={aiNote} />
      )}
      {!manager ? (
        <Section title="Lists you have sent">
          {data.lists.length ? (
            <div className="tbl-wrap"><table className="tbl">
              <thead><tr><th>Class</th><th>Students</th><th>Sent</th><th>Status</th><th></th></tr></thead>
              <tbody>{data.lists.map((l) => (
                <tr key={l.id}>
                  <td>{l.label}</td><td className="tabular-nums">{l.student_count}</td><td>{formatDateTime(l.created_at)}</td>
                  <td><Chip value={l.status} label={l.status === "pending" ? "Waiting" : l.status === "rejected" ? "Sent back" : undefined} />
                    {l.status === "rejected" && l.review_note ? <span className="block text-xs text-red">{l.review_note}</span> : null}</td>
                  <td><Link href={`/students/import/lists/${l.id}`} className="text-teal underline">{l.status === "pending" ? "Open or correct" : "Open"}</Link></td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <p className="text-sm text-muted">No lists sent yet.</p>}
        </Section>
      ) : null}
    </>
  );
}
