import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, one, rows } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { requireFeature } from "@/lib/guards";
import { formatPhone } from "@/lib/identifiers";
import { ROLE_LABELS, type SchoolRole } from "@/lib/permissions";
import { EMPLOYMENT_TYPES, STAFF_STATUS_LABELS, staffName, todayLagos } from "@/lib/school";
import { ActionForm } from "@/components/action-form";
import { Chip, Empty, Field, PageHeader, Section, SelectField, formatDate, formatDateTime } from "@/components/ui";
import { giveStaffLogin, setStaffStatus, updateStaff } from "@/app/actions/staff";

export const metadata: Metadata = { title: "Staff member" };

type Staff = {
  id: number; staff_no: string; user_id: number | null; title: string; first_name: string; last_name: string; other_names: string;
  gender: string | null; date_of_birth: string | null; phone: string | null; email: string | null; address: string; qualification: string;
  department_id: number | null; position_id: number | null; employment_type: string; employed_on: string | null; status: string;
  exited_on: string | null; exit_reason: string; department: string | null; position: string | null;
};

const EVENT_LABELS: Record<string, string> = {
  hired: "Joined", position_changed: "Position changed", department_changed: "Department changed", type_changed: "Employment type changed",
  status_changed: "Status changed", exited: "Left the school", rejoined: "Rejoined",
};

export default async function StaffMemberPage({ params }: PageProps<"/staff/[id]">) {
  const id = parseId((await params).id);
  if (!id) notFound();
  const me = await requireSchoolUser("staff.manage");
  await requireFeature(me, "academics");
  const data = await withContext(contextOf(me), async (tx) => {
    const s = await one<Staff>(tx, sql`
      select st.*, st.email::text as email, d.name as department, p.name as position
      from staff st left join departments d on d.id = st.department_id left join positions p on p.id = st.position_id where st.id = ${id}`);
    if (!s) return null;
    const roles = s.user_id ? await rows<{ role: SchoolRole; status: string; title: string }>(tx, sql`
      select role, status, title from memberships where user_id = ${s.user_id} and role <> 'parent'`) : [];
    const teaching = await rows<{ session: string; arm: string; subject: string | null }>(tx, sql`
      select x.name as session, c.name || ' ' || a.name as arm, null as subject from class_teacher_assignments ct
        join academic_sessions x on x.id = ct.session_id join class_arms a on a.id = ct.class_arm_id join classes c on c.id = a.class_id
        where ct.staff_id = ${id} and x.status = 'active'
      union all
      select x.name, c.name || ' ' || a.name, sb.name from subject_teacher_assignments sa
        join academic_sessions x on x.id = sa.session_id join class_arms a on a.id = sa.class_arm_id join classes c on c.id = a.class_id
        join subjects sb on sb.id = sa.subject_id
        where sa.staff_id = ${id} and x.status = 'active'
      order by 3 nulls first, 2`);
    const history = await rows<{ id: number; event: string; details: Record<string, string | null>; effective_on: string; created_at: string; by: string | null }>(tx, sql`
      select h.id, h.event, h.details, h.effective_on, h.created_at, u.full_name as by
      from staff_employment_history h left join users u on u.id = h.recorded_by where h.staff_id = ${id} order by h.id desc`);
    const departments = await rows<{ id: number; name: string }>(tx, sql`select id, name from departments order by name`);
    const positions = await rows<{ id: number; name: string }>(tx, sql`select id, name from positions order by name`);
    return { s, roles, teaching, history, departments, positions };
  });
  if (!data) notFound();
  const { s } = data;
  const name = staffName(s);
  const lookup = (kind: "department" | "position", v: number | string | null | undefined) =>
    (kind === "department" ? data.departments : data.positions).find((x) => v != null && x.id === Number(v))?.name ?? "none";

  return (
    <>
      <div className="mb-2"><Link href="/staff" className="text-sm text-teal underline">← Staff</Link></div>
      <PageHeader title={name} intro={<>{s.staff_no} · {s.position ?? "No position"}{s.department ? `, ${s.department}` : ""} · <Chip value={s.status === "active" ? "active" : s.status === "on_leave" ? "trial" : "off"} label={STAFF_STATUS_LABELS[s.status]} /></>} />

      <div className="grid gap-x-10 lg:grid-cols-2">
        <Section title="Teaching this session">
          {data.teaching.length === 0 ? <Empty>No classes or subjects assigned. Assign them under Classes and subjects → Teacher assignments.</Empty> : (
            <ul>{data.teaching.map((t, i) => <li key={i} className="border-b border-rule py-1.5 text-sm">{t.subject ? <>{t.subject} · <b>{t.arm}</b></> : <><b>Class teacher</b> of {t.arm}</>}</li>)}</ul>
          )}
        </Section>

        <Section title="Termly sign-in">
          {data.roles.length ? (
            <ul className="mb-3">{data.roles.map((r) => (
              <li key={r.role} className="border-b border-rule py-1.5 text-sm">{ROLE_LABELS[r.role]}{r.title ? ` (${r.title})` : ""} · <Chip value={r.status} label={r.status === "active" ? "Active" : "No access"} /></li>
            ))}</ul>
          ) : <Empty>This person cannot sign in.</Empty>}
          {s.status !== "exited" ? (
            <ActionForm action={giveStaffLogin} submit="Give sign-in" className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="staff_id" value={s.id} />
              <SelectField label="Role" name="role" options={[{ value: "teacher", label: "Teacher" }, { value: "bursar", label: "Bursar / accountant" }, { value: "school_admin", label: "School administrator" }]} />
              <Field label="Job title shown" name="title" placeholder="e.g. Class teacher" />
            </ActionForm>
          ) : null}
          <p className="mt-2 text-xs text-muted">Passwords and access are managed under Users and roles.</p>
        </Section>
      </div>

      <Section title="Details">
        <ActionForm action={updateStaff} submit="Save details" resetOnSuccess={false} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <input type="hidden" name="staff_id" value={s.id} />
          <Field label="Title" name="title" defaultValue={s.title} />
          <Field label="First name" name="first_name" defaultValue={s.first_name} required />
          <Field label="Surname" name="last_name" defaultValue={s.last_name} required />
          <Field label="Other names" name="other_names" defaultValue={s.other_names} />
          <SelectField label="Gender" name="gender" required={false} defaultValue={s.gender ?? ""} options={[{ value: "", label: "—" }, { value: "female", label: "Female" }, { value: "male", label: "Male" }]} />
          <Field label="Date of birth" name="date_of_birth" type="date" defaultValue={s.date_of_birth} />
          <Field label="Phone" name="phone" defaultValue={formatPhone(s.phone)} inputMode="tel" />
          <Field label="Email" name="email" type="email" defaultValue={s.email} />
          <Field label="Address" name="address" defaultValue={s.address} />
          <Field label="Qualification" name="qualification" defaultValue={s.qualification} />
          <SelectField label="Department" name="department_id" required={false} defaultValue={s.department_id ?? ""} options={[{ value: "", label: "—" }, ...data.departments.map((d) => ({ value: d.id, label: d.name }))]} />
          <SelectField label="Position" name="position_id" required={false} defaultValue={s.position_id ?? ""} options={[{ value: "", label: "—" }, ...data.positions.map((d) => ({ value: d.id, label: d.name }))]} />
          <SelectField label="Employment" name="employment_type" defaultValue={s.employment_type} options={Object.entries(EMPLOYMENT_TYPES).map(([value, label]) => ({ value, label }))} />
          <Field label="Employed on" name="employed_on" type="date" defaultValue={s.employed_on} />
        </ActionForm>
      </Section>

      <div className="grid gap-x-10 lg:grid-cols-2">
        <Section title="Employment status">
          <ActionForm action={setStaffStatus} submit="Save status" resetOnSuccess={false} className="grid gap-3 sm:grid-cols-2"
            confirm="Change this staff member's status? Recording that they left also removes their sign-in to this school.">
            <input type="hidden" name="staff_id" value={s.id} />
            <SelectField label="Status" name="status" defaultValue={s.status} options={Object.entries(STAFF_STATUS_LABELS).map(([value, label]) => ({ value, label }))} />
            <Field label="Left on (if leaving)" name="exited_on" type="date" defaultValue={s.exited_on ?? todayLagos()} />
            <Field label="Reason (if leaving)" name="exit_reason" defaultValue={s.exit_reason} />
          </ActionForm>
        </Section>

        <Section title="Employment history">
          <ul>
            {data.history.map((h) => (
              <li key={h.id} className="border-b border-rule py-2 text-sm">
                <b>{EVENT_LABELS[h.event]}</b> · {formatDate(h.effective_on)}
                {h.event === "position_changed" ? ` · ${lookup("position", h.details.from)} → ${lookup("position", h.details.to)}` : ""}
                {h.event === "department_changed" ? ` · ${lookup("department", h.details.from)} → ${lookup("department", h.details.to)}` : ""}
                {h.event === "type_changed" ? ` · ${EMPLOYMENT_TYPES[h.details.from ?? ""]} → ${EMPLOYMENT_TYPES[h.details.to ?? ""]}` : ""}
                {h.event === "status_changed" || h.event === "exited" || h.event === "rejoined" ? ` · ${STAFF_STATUS_LABELS[h.details.from ?? ""]} → ${STAFF_STATUS_LABELS[h.details.to ?? ""]}${h.details.reason ? ` (${h.details.reason})` : ""}` : ""}
                <br /><span className="text-muted">Recorded {formatDateTime(h.created_at)}{h.by ? ` by ${h.by}` : ""}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </>
  );
}
