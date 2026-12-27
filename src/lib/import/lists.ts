import "server-only";
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "@/lib/db";
import type { ImportRow } from "@/lib/import/students";

export type ClassList = {
  id: number; class_arm_id: number; label: string; session: string; status: "pending" | "approved" | "rejected" | "withdrawn";
  student_count: number; source: string; note: string; submitted_by: number; submitted_by_name: string;
  reviewed_by_name: string; reviewed_at: string | null; review_note: string; created_at: string; updated_at: string;
};

const COLS = sql`l.id, l.class_arm_id, c.name || ' ' || a.name as label, s.name as session, l.status, l.student_count, l.source, l.note,
  l.submitted_by, l.submitted_by_name, l.reviewed_by_name, l.reviewed_at, l.review_note, l.created_at, l.updated_at`;
const FROM = sql`class_list_submissions l join class_arms a on a.id = l.class_arm_id join classes c on c.id = a.class_id
  join academic_sessions s on s.id = l.session_id`;

/** Lists the signed-in person may see (Row-Level Security decides), newest first. */
export async function classLists(tx: Tx, status?: string) {
  return rows<ClassList>(tx, sql`select ${COLS} from ${FROM}
    where (${status ?? null}::text is null or l.status = ${status ?? null}) order by (l.status = 'pending') desc, l.created_at desc limit 200`);
}

export async function classList(tx: Tx, id: number) {
  return one<ClassList & { rows: ImportRow[] }>(tx, sql`select ${COLS}, l.rows from ${FROM} where l.id = ${id}`);
}

export async function pendingClassLists(tx: Tx) {
  return (await one<{ n: number }>(tx, sql`select count(*)::int n from class_list_submissions where status = 'pending'`))?.n ?? 0;
}
