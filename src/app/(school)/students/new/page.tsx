import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { arms as loadArms, currentSession } from "@/lib/academics-data";
import { formatPhone } from "@/lib/identifiers";
import { todayLagos } from "@/lib/school";
import { Notice, PageHeader } from "@/components/ui";
import { AdmissionForm } from "./admission-form";

export const metadata: Metadata = { title: "Admit a student" };

export default async function NewStudentPage() {
  const me = await requireSchoolUser("students.manage");
  await requireFeature(me, "academics");
  const data = await withContext(contextOf(me), async (tx) => {
    const session = await currentSession(tx);
    const arms = await loadArms(tx, session?.id);
    const guardians = await rows<{ id: number; full_name: string; phone: string | null; children: string | null }>(tx, sql`
      select g.id, g.full_name, g.phone,
             string_agg(s.first_name || ' ' || s.last_name, ', ' order by s.first_name) as children
      from guardians g left join student_guardians sg on sg.guardian_id = g.id left join students s on s.id = sg.student_id
      group by g.id order by g.full_name`);
    return { session, arms, guardians };
  });

  return (
    <>
      <PageHeader title="Admit a student" intro={<Link href="/students" className="text-teal underline">← All students</Link>} />
      {!data.session ? (
        <Notice tone="warn">There is no current session. <Link href="/academics" className="underline">Set the current term</Link> before admitting students.</Notice>
      ) : (
        <AdmissionForm
          session={data.session.name}
          today={todayLagos()}
          arms={data.arms.map((a) => ({ value: a.id, label: `${a.label} (${a.students}${a.capacity ? `/${a.capacity}` : ""})` }))}
          guardians={data.guardians.map((g) => ({
            value: g.id, label: `${g.full_name}${g.phone ? ` · ${formatPhone(g.phone)}` : ""}${g.children ? ` · parent of ${g.children}` : ""}`,
          }))}
        />
      )}
    </>
  );
}
