import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { hasFeature } from "@/lib/guards";
import { aiConfigured } from "@/lib/ai/client";
import { flagDuplicates, importAccess } from "@/lib/import/access";
import { classList } from "@/lib/import/lists";
import { Chip, Notice, PageHeader, formatDateTime } from "@/components/ui";
import { ImportTool } from "../../import-tool";

export const metadata: Metadata = { title: "Class list" };
export const maxDuration = 120;

export default async function ClassListPage({ params }: PageProps<"/students/import/lists/[id]">) {
  const acc = await importAccess();
  if (!acc) redirect("/dashboard?denied=1");
  const id = parseId((await params).id);
  if (!id) notFound();
  const { me, manager } = acc;
  const l = await withContext(contextOf(me), (tx) => classList(tx, id));
  if (!l) notFound();
  const mine = l.submitted_by === me.userId;
  const editable = l.status === "pending" && (manager || mine);
  // Checked again when the list is opened, against every student the school has now.
  const rows = l.rows.map((r) => ({ ...r, notes: [] as string[] }));
  if (editable) await flagDuplicates(me, rows);
  const ai = (await hasFeature(me, "ai_assist")) && aiConfigured();
  const gender = (g: string) => (g === "male" ? "Male" : g === "female" ? "Female" : "—");

  return (
    <>
      <PageHeader title={`Class list: ${l.label}`}
        intro={<>{l.student_count} student(s) for {l.session}, sent by {l.submitted_by_name} on {formatDateTime(l.created_at)}.{" "}
          <Link href={manager ? "/students/import/lists" : "/students/import"} className="text-teal underline">Back</Link></>}
        actions={<Chip value={l.status} label={l.status === "pending" ? "Waiting for approval" : l.status === "rejected" ? "Sent back" : undefined} />} />
      {l.note ? <Notice>Note from {l.submitted_by_name}: {l.note}</Notice> : null}
      {l.status === "approved" ? <Notice tone="ok">Approved by {l.reviewed_by_name} on {formatDateTime(l.reviewed_at)}. The students are on the Students page.</Notice> : null}
      {l.status === "rejected" ? <Notice tone="error">Sent back by {l.reviewed_by_name} on {formatDateTime(l.reviewed_at)}: {l.review_note}{mine ? " Correct the list and send it again from Send your class list." : ""}</Notice> : null}
      {l.status === "withdrawn" ? <Notice>Withdrawn by {l.submitted_by_name}. Nothing was saved.</Notice> : null}

      {editable ? (
        <ImportTool mode={manager ? "review" : "edit"} listId={l.id} fixedArmId={l.class_arm_id} canWithdraw={mine}
          arms={[{ id: l.class_arm_id, label: l.label, students: 0 }]} session={l.session} ai={ai} aiNote={null} initialRows={rows} />
      ) : (
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>#</th><th>Surname</th><th>First name</th><th>Other names</th><th>Gender</th><th>Date of birth</th><th>Admission no.</th><th>Parent</th><th>Phone</th></tr></thead>
          <tbody>{l.rows.map((r, i) => (
            <tr key={r.key}>
              <td className="text-muted tabular-nums">{i + 1}</td><td>{r.surname}</td><td>{r.first_name}</td><td>{r.middle_name}</td>
              <td>{gender(r.gender)}</td><td>{r.date_of_birth || "—"}</td><td>{r.admission_no || (l.status === "approved" ? "Given automatically" : "Automatic")}</td>
              <td>{r.parent_name}</td><td>{r.parent_phone}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  );
}
