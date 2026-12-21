import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { formatPhone } from "@/lib/identifiers";
import { ROLE_LABELS, type SchoolRole } from "@/lib/permissions";
import { EMPLOYMENT_TYPES, STAFF_STATUS_LABELS, staffName } from "@/lib/school";
import { ActionForm } from "@/components/action-form";
import { Chip, Empty, Field, PageHeader, Section, SelectField } from "@/components/ui";
import { addDepartmentOrPosition, createStaff } from "@/app/actions/staff";

export const metadata: Metadata = { title: "Staff" };

type Row = {
  id: string; staff_no: string; title: string; first_name: string; last_name: string; phone: string | null; email: string | null;
  department: string | null; position: string | null; employment_type: string; status: string; roles: SchoolRole[] | null;
  classes: number; subjects: number;
};

const STATUS_CHIP: Record<string, string> = { active: "active", on_leave: "trial", exited: "off" };

export default async function StaffPage({ searchParams }: PageProps<"/staff">) {
  const me = await requireSchoolUser("staff.manage");
  await requireFeature(me, "academics");
  const sp = await searchParams;
  const showAll = sp.show === "all";
  const data = await withContext(contextOf(me), async (tx) => {
    const list = await rows<Row>(tx, sql`
      select st.id, st.staff_no, st.title, st.first_name, st.last_name, st.phone, st.email::text, d.name as department, p.name as position,
             st.employment_type, st.status,
             (select array_agg(m.role order by m.role) from memberships m where m.user_id = st.user_id and m.status = 'active' and m.role <> 'parent') as roles,
             (select count(*)::int from class_teacher_assignments ct join academic_sessions s on s.id = ct.session_id and s.status = 'active' where ct.staff_id = st.id) as classes,
             (select count(*)::int from subject_teacher_assignments sa join academic_sessions s on s.id = sa.session_id and s.status = 'active' where sa.staff_id = st.id) as subjects
      from staff st left join departments d on d.id = st.department_id left join positions p on p.id = st.position_id
      where (${showAll} or st.status <> 'exited')
      order by st.status = 'exited', d.name nulls last, st.last_name, st.first_name`);
    const departments = await rows<{ id: string; name: string }>(tx, sql`select id, name from departments order by name`);
    const positions = await rows<{ id: string; name: string }>(tx, sql`select id, name from positions order by name`);
    return { list, departments, positions };
  });

  return (
    <>
      <PageHeader title="Staff" intro="Staff records, departments and positions. Giving someone a sign-in lets them use Termly in their role."
        actions={<Link href={showAll ? "/staff" : "/staff?show=all"} className="btn btn-ghost">{showAll ? "Hide staff who left" : "Include staff who left"}</Link>} />

      {data.list.length === 0 ? <Empty>No staff records yet.</Empty> : (
        <div className="tbl-wrap max-w-full overflow-x-auto mb-8">
          <table className="tbl">
            <thead><tr><th>Name</th><th>Department / position</th><th>Contact</th><th>Teaching (this session)</th><th>Sign-in</th><th>Status</th></tr></thead>
            <tbody>
              {data.list.map((s) => (
                <tr key={s.id}>
                  <td><Link href={`/staff/${s.id}`} className="font-semibold text-teal hover:underline">{staffName(s)}</Link><br /><span className="text-sm text-muted">{s.staff_no}</span></td>
                  <td className="text-sm">{s.department ?? "—"}<br /><span className="text-muted">{s.position ?? ""} · {EMPLOYMENT_TYPES[s.employment_type]}</span></td>
                  <td className="text-sm">{formatPhone(s.phone) || "—"}{s.email ? <><br /><span className="text-muted">{s.email}</span></> : null}</td>
                  <td className="text-sm">{s.classes ? `Class teacher of ${s.classes}` : ""}{s.classes && s.subjects ? " · " : ""}{s.subjects ? `${s.subjects} subject classes` : ""}{!s.classes && !s.subjects ? "—" : ""}</td>
                  <td className="text-sm">{s.roles?.length ? s.roles.map((r) => ROLE_LABELS[r]).join(", ") : <span className="text-muted">None</span>}</td>
                  <td><Chip value={STATUS_CHIP[s.status]} label={STAFF_STATUS_LABELS[s.status]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Section title="Add a staff member">
        <ActionForm action={createStaff} submit="Add staff member" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Title" name="title" placeholder="Mr, Mrs, Miss, Dr" />
          <Field label="First name" name="first_name" required />
          <Field label="Surname" name="last_name" required />
          <SelectField label="Gender (optional)" name="gender" required={false} options={[{ value: "", label: "—" }, { value: "female", label: "Female" }, { value: "male", label: "Male" }]} />
          <Field label="Phone" name="phone" inputMode="tel" placeholder="0803 555 0111" />
          <Field label="Email" name="email" type="email" />
          <SelectField label="Department (optional)" name="department_id" required={false} options={[{ value: "", label: "—" }, ...data.departments.map((d) => ({ value: d.id, label: d.name }))]} />
          <SelectField label="Position (optional)" name="position_id" required={false} options={[{ value: "", label: "—" }, ...data.positions.map((d) => ({ value: d.id, label: d.name }))]} />
          <SelectField label="Employment" name="employment_type" options={Object.entries(EMPLOYMENT_TYPES).map(([value, label]) => ({ value, label }))} />
          <Field label="Employed on" name="employed_on" type="date" />
          <Field label="Qualification" name="qualification" />
          <Field label="Staff number" name="staff_no" hint="Leave empty to issue the next number." />
          <SelectField label="Termly sign-in" name="login_role" required={false} options={[
            { value: "", label: "No sign-in" }, { value: "teacher", label: "Teacher" }, { value: "bursar", label: "Bursar / accountant" },
            { value: "school_admin", label: "School administrator" },
          ]} />
          <Field label="Job title shown in Termly" name="login_title" placeholder="e.g. Class teacher" />
        </ActionForm>
      </Section>

      <div className="grid gap-x-10 lg:grid-cols-2">
        <Section title="Departments">
          <p className="mb-3 text-sm text-muted">{data.departments.map((d) => d.name).join(", ") || "None yet."}</p>
          <ActionForm action={addDepartmentOrPosition} submit="Add department" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="kind" value="department" />
            <Field label="New department" name="name" required />
          </ActionForm>
        </Section>
        <Section title="Positions">
          <p className="mb-3 text-sm text-muted">{data.positions.map((d) => d.name).join(", ") || "None yet."}</p>
          <ActionForm action={addDepartmentOrPosition} submit="Add position" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="kind" value="position" />
            <Field label="New position" name="name" required />
          </ActionForm>
        </Section>
      </div>
    </>
  );
}
