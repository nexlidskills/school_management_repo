import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { importAccess } from "@/lib/import/access";
import { classLists } from "@/lib/import/lists";
import { Chip, Notice, PageHeader, formatDateTime } from "@/components/ui";

export const metadata: Metadata = { title: "Class lists from teachers" };

export default async function ClassListsPage({ searchParams }: PageProps<"/students/import/lists">) {
  const acc = await importAccess();
  if (!acc) redirect("/dashboard?denied=1");
  const { done, show } = await searchParams;
  const status = show === "all" ? undefined : "pending";
  const lists = await withContext(contextOf(acc.me), (tx) => classLists(tx, status));

  return (
    <>
      <PageHeader title="Class lists from teachers"
        intro={<>Class teachers send their class lists here. {acc.manager ? "Open a list to check it, correct it if needed, then approve it (the students are admitted) or send it back." : ""} <Link href="/students/import" className="text-teal underline">Back</Link></>} />
      {done === "approved" ? <Notice tone="ok">The list was approved and the students were admitted.</Notice> : null}
      {done === "rejected" ? <Notice tone="ok">The list was sent back to the teacher.</Notice> : null}
      <p className="mb-3 text-sm">
        {status ? <>Showing lists waiting for approval. <Link href="?show=all" className="text-teal underline">Show all</Link></>
          : <>Showing all lists. <Link href="?" className="text-teal underline">Only those waiting</Link></>}
      </p>
      {lists.length ? (
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>Class</th><th>Students</th><th>Sent by</th><th>Sent</th><th>Status</th><th></th></tr></thead>
          <tbody>{lists.map((l) => (
            <tr key={l.id}>
              <td>{l.label} <span className="text-xs text-muted">{l.session}</span></td>
              <td className="tabular-nums">{l.student_count}</td>
              <td>{l.submitted_by_name}</td>
              <td>{formatDateTime(l.created_at)}</td>
              <td><Chip value={l.status} label={l.status === "pending" ? "Waiting" : l.status === "rejected" ? "Sent back" : undefined} />
                {l.reviewed_by_name ? <span className="block text-xs text-muted">by {l.reviewed_by_name}</span> : null}</td>
              <td><Link href={`/students/import/lists/${l.id}`} className="text-teal underline">{l.status === "pending" && acc.manager ? "Review" : "Open"}</Link></td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <p className="text-sm text-muted">{status ? "No class lists are waiting." : "No class lists yet."}</p>}
    </>
  );
}
