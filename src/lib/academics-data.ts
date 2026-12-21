import "server-only";
import { parseId } from "@/lib/ids";
import { sql } from "drizzle-orm";
import { rows, one, type Tx } from "@/lib/db";

export type SessionRow = { id: number; name: string; starts_on: string; ends_on: string; status: string };
export type TermRow = {
  id: number; session_id: number; ordinal: number; name: string; starts_on: string; ends_on: string;
  next_term_begins_on: string | null; status: string;
};
export type ArmRow = {
  id: number; class_id: number; class_name: string; arm: string; label: string; level: string; sort_order: number;
  status: string; capacity: number | null; students: number;
};

export async function sessionsWithTerms(tx: Tx) {
  const sessions = await rows<SessionRow>(tx, sql`select id, name, starts_on, ends_on, status from academic_sessions order by starts_on desc`);
  const terms = await rows<TermRow>(tx, sql`
    select id, session_id, ordinal, name, starts_on, ends_on, next_term_begins_on, status from terms order by starts_on`);
  return sessions.map((s) => ({ ...s, terms: terms.filter((t) => t.session_id === s.id) }));
}

export async function currentTerm(tx: Tx) {
  return one<TermRow & { session: string }>(tx, sql`
    select t.id, t.session_id, t.ordinal, t.name, t.starts_on, t.ends_on, t.next_term_begins_on, t.status, s.name as session
    from terms t join academic_sessions s on s.id = t.session_id where t.status = 'active'`);
}

export async function currentSession(tx: Tx) {
  return one<SessionRow>(tx, sql`select id, name, starts_on, ends_on, status from academic_sessions where status = 'active'`);
}

/** Pick the session named in the URL, else the current one, else the latest. */
export async function chosenSession(tx: Tx, requested?: string | string[]) {
  const list = await rows<SessionRow>(tx, sql`select id, name, starts_on, ends_on, status from academic_sessions order by starts_on desc`);
  const want = parseId(requested);
  const chosen = list.find((s) => s.id === want) ?? list.find((s) => s.status === "active") ?? list[0];
  return { list, chosen };
}

/** Class arms with the number of students currently in each (for the given session). */
export async function arms(tx: Tx, sessionId?: number | null, includeArchived = false) {
  return rows<ArmRow>(tx, sql`
    select a.id, c.id as class_id, c.name as class_name, a.name as arm, c.name || ' ' || a.name as label, c.level, c.sort_order,
           a.status, a.capacity,
           (select count(*)::int from enrollments e where e.class_arm_id = a.id and e.status = 'active'
              and (${sessionId ?? null}::bigint is null or e.session_id = ${sessionId ?? null}::bigint)) as students
    from class_arms a join classes c on c.id = a.class_id
    where (${includeArchived} or (a.status = 'active' and c.status = 'active'))
    order by c.sort_order, c.name, a.name`);
}

export async function staffDirectory(tx: Tx) {
  return rows<{ staff_id: number; display_name: string; user_id: number | null }>(tx, sql`select * from app.staff_directory()`);
}
