import "server-only";
import { sql } from "drizzle-orm";
import { rows, type Tx } from "@/lib/db";

/** Counts per school for the platform team (numbers only; see app.platform_school_stats). */
export type SchoolStats = {
  school_id: number; current_term: string | null;
  students_active: number; students_left: number; students_new_this_term: number;
  classes: number; subjects: number;
  staff_records: number; admins: number; bursars: number; teachers: number;
  parent_accounts: number; guardians: number; guardians_with_sign_in: number; families: number;
  users_active_7d: number; last_activity: string | null;
  registers_this_term: number; results_published_this_term: number; report_cards_published: number;
  bills_this_term: number; payments_this_term: number; fee_setup_this_term: number;
  announcements_published: number; has_logo: boolean; phones_with_notifications: number;
};

export async function schoolStats(tx: Tx): Promise<Map<number, SchoolStats>> {
  const r = await rows<SchoolStats>(tx, sql`select * from app.platform_school_stats()`);
  return new Map(r.map((x) => [Number(x.school_id), { ...x, school_id: Number(x.school_id) }]));
}

/** The steps a new school goes through, worked out from its counts. */
export function setupSteps(s: SchoolStats | undefined): { label: string; done: boolean }[] {
  const z = (n: number | undefined) => (n ?? 0) > 0;
  return [
    { label: "Current term set", done: !!s?.current_term },
    { label: "Classes created", done: z(s?.classes) },
    { label: "Subjects added", done: z(s?.subjects) },
    { label: "Students added", done: z(s?.students_active) },
    { label: "Teachers can sign in", done: z(s?.teachers) },
    { label: "Logo uploaded", done: !!s?.has_logo },
    { label: "Fees set up for this term", done: z(s?.fee_setup_this_term) },
    { label: "Parents can sign in", done: z(s?.guardians_with_sign_in) },
    { label: "First register taken this term", done: z(s?.registers_this_term) },
    { label: "Results published this term", done: z(s?.results_published_this_term) },
  ];
}

/** "3 days ago", "today", "never". */
export function sinceText(d: string | null): string {
  if (!d) return "Never";
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`;
}

/** Schools the platform team should look at: renewals due, nobody using it, or stuck setting up. */
export function needsAttention(list: { id: number; name: string; status: string; ends: string | Date | null }[], stats: Map<number, SchoolStats>) {
  const now = Date.now();
  const soon = new Date(now + 30 * 86_400_000).toISOString().slice(0, 10);
  return list.flatMap((r) => {
    if (r.status === "suspended") return [];
    const s = stats.get(r.id); const out: string[] = [];
    const ends = r.ends ? new Date(r.ends).toISOString().slice(0, 10) : null;
    if (ends && ends <= soon) out.push(`subscription ends ${new Date(ends).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`);
    if (!s?.last_activity) out.push("no one has signed in yet");
    else if (now - new Date(s.last_activity).getTime() > 14 * 86_400_000) out.push(`last used ${sinceText(s.last_activity).toLowerCase()}`);
    const steps = setupSteps(s); const left = steps.filter((x) => !x.done).length;
    if (left >= 5) out.push(`setting up: ${steps.length - left} of ${steps.length} steps done`);
    return out.length ? [{ id: r.id, name: r.name, out }] : [];
  });
}
