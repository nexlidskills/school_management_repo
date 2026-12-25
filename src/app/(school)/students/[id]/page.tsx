import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf, getSchoolFeatures } from "@/lib/auth/session";
import { attendancePercent, flagPercent, type Counts } from "@/lib/attendance";
import { MarkChip, Percent } from "../../attendance/tabs";
import { studentReportCards } from "@/lib/results";
import { invoiceState, naira } from "@/lib/money";
import { withContext, one, rows } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { requireFeature } from "@/lib/guards";
import { arms as loadArms, currentSession } from "@/lib/academics-data";
import { roleCan } from "@/lib/permissions";
import { formatPhone } from "@/lib/identifiers";
import {
  BLOOD_GROUPS, ENROLLMENT_STATUS_LABELS, GENOTYPES, RELATIONSHIPS, STUDENT_STATUS_LABELS, ageOn, cap, studentName, todayLagos,
} from "@/lib/school";
import { ActionForm } from "@/components/action-form";
import { Avatar } from "@/components/avatar";
import { Check, Chip, Empty, Field, Notice, PageHeader, Section, SelectField, TextArea, formatDate, formatDateTime } from "@/components/ui";
import {
  addEmergencyContact, addGuardian, addPreviousSchool, changeStudentStatus, givePortalAccess, placeStudent, readmitStudent,
  removeEmergencyContact, removePreviousSchool, unlinkGuardian, updateStudent, uploadPhoto,
} from "@/app/actions/students";

export const metadata: Metadata = { title: "Student" };

type Student = {
  id: number; admission_no: string; first_name: string; middle_name: string; last_name: string; gender: string; date_of_birth: string | null;
  admitted_on: string; state_of_origin: string; lga: string; nationality: string; religion: string; blood_group: string | null;
  genotype: string | null; medical_notes: string; address: string; status: string; status_changed_on: string | null;
  family_id: number | null; family: string | null; has_photo: boolean;
};

const STATUS_CHIP: Record<string, string> = { active: "active", transferred: "off", withdrawn: "removed", graduated: "add-on" };

export default async function StudentPage({ params }: PageProps<"/students/[id]">) {
  const id = parseId((await params).id);
  if (!id) notFound();
  const me = await requireSchoolUser("students.view");
  await requireFeature(me, "academics");
  const canManage = roleCan(me.membership.role, "students.manage");
  const showAttendance = roleCan(me.membership.role, "attendance.view") && (await getSchoolFeatures(me.membership.schoolId)).has("attendance");
  const showResults = roleCan(me.membership.role, "scores.enter") && (await getSchoolFeatures(me.membership.schoolId)).has("results");
  const showFees = roleCan(me.membership.role, "finance.view") && (await getSchoolFeatures(me.membership.schoolId)).has("finance");

  const data = await withContext(contextOf(me), async (tx) => {
    const s = await one<Student>(tx, sql`
      select s.*, f.name as family, exists (select 1 from student_photos p where p.student_id = s.id) as has_photo
      from students s left join families f on f.id = s.family_id where s.id = ${id}`);
    if (!s) return null;
    const enrollments = await rows<{ id: number; session: string; arm: string; starts_on: string; ends_on: string | null; status: string; note: string; class_teacher: string | null }>(tx, sql`
      select e.id, x.name as session, c.name || ' ' || a.name as arm, e.starts_on, e.ends_on, e.status, e.note,
        (select d.display_name from class_teacher_assignments ct join app.staff_directory() d on d.staff_id = ct.staff_id
          where ct.class_arm_id = e.class_arm_id and ct.session_id = e.session_id) as class_teacher
      from enrollments e join academic_sessions x on x.id = e.session_id
      join class_arms a on a.id = e.class_arm_id join classes c on c.id = a.class_id
      where e.student_id = ${id} order by e.starts_on desc, e.created_at desc`);
    const guardians = await rows<{ id: number; full_name: string; phone: string | null; email: string | null; occupation: string; relationship: string; is_primary: boolean; can_pick_up: boolean; has_login: boolean }>(tx, sql`
      select g.id, g.full_name, g.phone, g.email::text, g.occupation, sg.relationship, sg.is_primary, sg.can_pick_up, g.user_id is not null as has_login
      from student_guardians sg join guardians g on g.id = sg.guardian_id where sg.student_id = ${id} order by sg.is_primary desc, g.full_name`);
    const contacts = await rows<{ id: number; full_name: string; relationship: string; phone: string }>(tx, sql`
      select id, full_name, relationship, phone from emergency_contacts where student_id = ${id} order by priority, created_at`);
    const previous = await rows<{ id: number; school_name: string; last_class: string; left_on: string | null; reason: string }>(tx, sql`
      select id, school_name, last_class, left_on, reason from previous_schools where student_id = ${id} order by left_on desc nulls last`);
    const history = await rows<{ id: number; from_status: string | null; to_status: string; effective_on: string; reason: string; destination_school: string; recorded_by_name: string; created_at: string }>(tx, sql`
      select id, from_status, to_status, effective_on, reason, destination_school, recorded_by_name, created_at
      from student_status_history where student_id = ${id} order by created_at desc`);
    const siblings = s.family_id ? await rows<{ id: number; first_name: string; middle_name: string; last_name: string; status: string; arm: string | null }>(tx, sql`
      select s.id, s.first_name, s.middle_name, s.last_name, s.status, c.name || ' ' || a.name as arm
      from students s left join enrollments e on e.student_id = s.id and e.status = 'active'
      left join class_arms a on a.id = e.class_arm_id left join classes c on c.id = a.class_id
      where s.family_id = ${s.family_id} and s.id <> ${id} order by s.date_of_birth`) : [];
    const session = await currentSession(tx);
    const arms = canManage ? await loadArms(tx, session?.id) : [];
    const allGuardians = canManage ? await rows<{ id: number; full_name: string }>(tx, sql`
      select id, full_name from guardians where id not in (select guardian_id from student_guardians where student_id = ${id}) order by full_name`) : [];
    // Attendance: totals per term, and the days missed or late in the latest term (Row-Level Security applies).
    const attendance = showAttendance ? await rows<Counts & { term_id: number; term: string }>(tx, sql`
      select t.id as term_id, t.name || ', ' || x.name as term, count(*)::int days,
             count(*) filter (where r.status = 'present')::int present, count(*) filter (where r.status = 'absent')::int absent,
             count(*) filter (where r.status = 'late')::int late, count(*) filter (where r.status = 'excused')::int excused
      from attendance_records r join attendance_registers g on g.id = r.register_id
      join terms t on t.id = g.term_id join academic_sessions x on x.id = t.session_id
      where r.student_id = ${id} group by t.id, x.name order by t.starts_on desc`) : [];
    const missed = attendance.length ? await rows<{ taken_on: string; status: string; note: string; arm: string }>(tx, sql`
      select g.taken_on, r.status, r.note, c.name || ' ' || a.name as arm
      from attendance_records r join attendance_registers g on g.id = r.register_id
      join class_arms a on a.id = g.class_arm_id join classes c on c.id = a.class_id
      where r.student_id = ${id} and g.term_id = ${attendance[0].term_id} and r.status <> 'present'
      order by g.taken_on desc`) : [];
    const flag = showAttendance ? await flagPercent(tx) : 75;
    // Published report cards this person may see (Row-Level Security: administrators and the class teacher).
    const cards = showResults ? await studentReportCards(tx, id) : [];
    // This student's bills (finance staff only; Row-Level Security agrees).
    const bills = showFees ? await rows<{ id: number; invoice_no: string; title: string; total_kobo: number; paid_kobo: number; status: string }>(tx, sql`
      select id, invoice_no, title, total_kobo, paid_kobo, status from invoices where student_id = ${id} order by issued_on desc, id desc limit 6`) : [];
    return { s, enrollments, guardians, contacts, previous, history, siblings, session, arms, allGuardians, attendance, missed, flag, cards, bills };
  });
  if (!data) notFound();
  const { s } = data;
  const current = data.enrollments.find((e) => e.status === "active");
  const today = todayLagos();
  const armOptions = [{ value: "", label: "Choose…" }, ...data.arms.map((a) => ({ value: a.id, label: `${a.label} (${a.students})` }))];

  return (
    <>
      <div className="mb-2"><Link href="/students" className="text-sm text-teal underline">← Students</Link></div>
      <div className="mb-6 flex flex-wrap items-center gap-4">
        <Avatar id={s.id} hasPhoto={s.has_photo} initials={`${s.first_name[0]}${s.last_name[0]}`} size={72} />
        <div className="min-w-60 flex-1">
          <PageHeader title={studentName(s)} intro={
            <>
              {s.admission_no} · {current ? current.arm : "Not in a class"} · {cap(s.gender)}, {s.date_of_birth ? `${ageOn(s.date_of_birth, today)} years` : "date of birth not recorded"}{" "}
              <Chip value={STATUS_CHIP[s.status]} label={STUDENT_STATUS_LABELS[s.status]} />
            </>
          } />
        </div>
      </div>
      {s.status !== "active" ? (
        <Notice tone="warn">
          {STUDENT_STATUS_LABELS[s.status]} on {formatDate(s.status_changed_on)}. The student&apos;s records stay in the school&apos;s history.
        </Notice>
      ) : null}

      <div className="grid gap-x-10 lg:grid-cols-2">
        <Section title="Details">
          <dl className="grid grid-cols-[minmax(120px,auto)_1fr] gap-x-4 gap-y-1.5 text-sm">
            <Dt>Date of birth</Dt><dd>{s.date_of_birth ? formatDate(s.date_of_birth) : "Not recorded"}</dd>
            <Dt>Admitted</Dt><dd>{formatDate(s.admitted_on)}</dd>
            <Dt>State / LGA</Dt><dd>{[s.state_of_origin, s.lga].filter(Boolean).join(", ") || "—"}</dd>
            <Dt>Nationality</Dt><dd>{s.nationality}</dd>
            <Dt>Religion</Dt><dd>{s.religion || "—"}</dd>
            <Dt>Blood group / genotype</Dt><dd>{[s.blood_group, s.genotype].filter(Boolean).join(" / ") || "—"}</dd>
            <Dt>Medical notes</Dt><dd>{s.medical_notes || "—"}</dd>
            <Dt>Address</Dt><dd>{s.address || "—"}</dd>
            <Dt>Family</Dt><dd>{s.family ?? "—"}</dd>
            {current ? (<><Dt>Class teacher</Dt><dd>{current.class_teacher ?? "Not assigned"}</dd></>) : null}
          </dl>
          {data.siblings.length ? (
            <p className="mt-3 text-sm">
              <b>Siblings in this school:</b>{" "}
              {data.siblings.map((x, i) => (
                <span key={x.id}>{i ? ", " : ""}<Link href={`/students/${x.id}`} className="text-teal underline">{studentName(x)}</Link>{x.arm ? ` (${x.arm})` : ` (${STUDENT_STATUS_LABELS[x.status].toLowerCase()})`}</span>
              ))}
            </p>
          ) : null}
        </Section>

        <Section title="Parents and guardians">
          {data.guardians.length === 0 ? <Empty>None recorded.</Empty> : (
            <ul>
              {data.guardians.map((g) => (
                <li key={g.id} className="flex flex-wrap items-start justify-between gap-2 border-b border-rule py-2.5 text-sm">
                  <span>
                    <b>{g.full_name}</b> · {cap(g.relationship)}{g.is_primary ? " · main contact" : ""}
                    <br /><span className="text-muted">{[formatPhone(g.phone), g.email, g.occupation].filter(Boolean).join(" · ")}</span>
                    <br />{g.has_login ? <span className="chip chip-ok">Has parent-portal sign-in</span> : <span className="chip">No sign-in</span>}
                  </span>
                  {canManage ? (
                    <span className="flex flex-wrap gap-2">
                      {!g.has_login ? (
                        <ActionForm action={givePortalAccess} inline submit="Give portal sign-in" buttonClass="btn btn-ghost btn-sm">
                          <input type="hidden" name="guardian_id" value={g.id} />
                          <input type="hidden" name="student_id" value={s.id} />
                        </ActionForm>
                      ) : null}
                      <ActionForm action={unlinkGuardian} inline submit="Remove" buttonClass="btn btn-danger btn-sm"
                        confirm={`Remove ${g.full_name} as a parent/guardian of ${s.first_name}?`}>
                        <input type="hidden" name="guardian_id" value={g.id} />
                        <input type="hidden" name="student_id" value={s.id} />
                      </ActionForm>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {canManage ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-semibold text-teal">Add a parent or guardian</summary>
              <ActionForm action={addGuardian} submit="Add" className="mt-3 grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="student_id" value={s.id} />
                <SelectField label="Who" name="mode" options={[{ value: "new", label: "Someone new" }, { value: "existing", label: "A parent already in the school" }]} />
                <SelectField label="Existing parent (if chosen)" name="guardian_id" required={false}
                  options={[{ value: "", label: "—" }, ...data.allGuardians.map((g) => ({ value: g.id, label: g.full_name }))]} />
                <Field label="Full name (new)" name="full_name" />
                <Field label="Phone (new)" name="phone" inputMode="tel" />
                <Field label="Email (new)" name="email" type="email" />
                <Field label="Occupation (new)" name="occupation" />
                <SelectField label="Relationship" name="relationship" options={RELATIONSHIPS.map((r) => ({ value: r, label: cap(r) }))} />
                <div className="grid">
                  <Check label="Main contact" name="is_primary" />
                  <Check label="Give parent-portal sign-in" name="portal_access" />
                </div>
              </ActionForm>
            </details>
          ) : null}
        </Section>

        <Section title="Emergency contacts">
          {data.contacts.length === 0 ? <Empty>None recorded.</Empty> : (
            <ul>
              {data.contacts.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 border-b border-rule py-2 text-sm">
                  <span><b>{c.full_name}</b>{c.relationship ? ` · ${c.relationship}` : ""} · {formatPhone(c.phone)}</span>
                  {canManage ? (
                    <ActionForm action={removeEmergencyContact} inline submit="Remove" buttonClass="text-sm font-semibold text-red underline">
                      <input type="hidden" name="contact_id" value={c.id} />
                      <input type="hidden" name="student_id" value={s.id} />
                    </ActionForm>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {canManage ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-semibold text-teal">Add an emergency contact</summary>
              <ActionForm action={addEmergencyContact} submit="Add" className="mt-3 grid gap-3 sm:grid-cols-3">
                <input type="hidden" name="student_id" value={s.id} />
                <Field label="Name" name="full_name" required />
                <Field label="Relationship" name="relationship" />
                <Field label="Phone" name="phone" required inputMode="tel" />
              </ActionForm>
            </details>
          ) : null}
        </Section>

        <Section title="Previous schools">
          {data.previous.length === 0 ? <Empty>None recorded.</Empty> : (
            <ul>
              {data.previous.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-2 border-b border-rule py-2 text-sm">
                  <span><b>{p.school_name}</b>{p.last_class ? ` · last class ${p.last_class}` : ""}{p.left_on ? ` · left ${formatDate(p.left_on)}` : ""}
                    {p.reason ? <><br /><span className="text-muted">{p.reason}</span></> : null}</span>
                  {canManage ? (
                    <ActionForm action={removePreviousSchool} inline submit="Remove" buttonClass="text-sm font-semibold text-red underline">
                      <input type="hidden" name="row_id" value={p.id} />
                      <input type="hidden" name="student_id" value={s.id} />
                    </ActionForm>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {canManage ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-semibold text-teal">Add a previous school</summary>
              <ActionForm action={addPreviousSchool} submit="Add" className="mt-3 grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="student_id" value={s.id} />
                <Field label="School" name="school_name" required />
                <Field label="Last class" name="last_class" />
                <Field label="Left on" name="left_on" type="date" />
                <Field label="Reason for leaving" name="reason" />
              </ActionForm>
            </details>
          ) : null}
        </Section>
      </div>

      {showAttendance ? (
        <Section title="Attendance">
          {data.attendance.length === 0 ? <Empty>No attendance recorded yet.</Empty> : (
            <>
              <div className="tbl-wrap max-w-full overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Term</th><th className="text-right">Days</th><th className="text-right">Present</th><th className="text-right">Absent</th><th className="text-right">Late</th><th className="text-right">Excused</th><th className="text-right">Attendance</th></tr></thead>
                  <tbody>
                    {data.attendance.map((t) => (
                      <tr key={t.term_id}>
                        <td>{t.term}</td><td className="text-right tabular-nums">{t.days}</td><td className="text-right tabular-nums">{t.present}</td>
                        <td className="text-right tabular-nums">{t.absent}</td><td className="text-right tabular-nums">{t.late}</td><td className="text-right tabular-nums">{t.excused}</td>
                        <td className="text-right"><Percent value={attendancePercent(t)} flag={data.flag} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <h3 className="mt-4 mb-2 font-semibold">Days absent, late or excused in {data.attendance[0].term}</h3>
              {data.missed.length === 0 ? <Empty>Present every day.</Empty> : (
                <ul className="grid gap-x-6 sm:grid-cols-2">
                  {data.missed.map((m) => (
                    <li key={m.taken_on} className="flex items-center justify-between gap-2 border-b border-rule py-1.5 text-sm">
                      <span>{formatDate(m.taken_on)}{m.note ? <span className="text-muted"> · {m.note}</span> : null}</span>
                      <MarkChip mark={m.status} />
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </Section>
      ) : null}

      {showResults ? (
        <Section title="Report cards">
          {data.cards.length === 0 ? <Empty>No published report cards that you can see.</Empty> : (
            <ul>
              {data.cards.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-rule py-2 text-sm">
                  <span><b>{c.term_name}, {c.session}</b> · {c.label}{c.latest_version > 1 ? ` · version ${c.latest_version}` : ""}
                    {c.withdrawn ? <span className="chip chip-bad ml-2">Withdrawn (results reopened)</span> : null}</span>
                  <span className="flex gap-2">
                    <Link href={`/results/report/${c.id}`} className="btn btn-ghost btn-sm">View</Link>
                    <a href={`/results/report/${c.id}/pdf`} className="btn btn-ghost btn-sm">PDF</a>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}

      {showFees ? (
        <Section title="Fees" aside={<Link href={`/fees/accounts/${s.id}`} className="text-sm text-teal underline">Account and statement</Link>}>
          {data.bills.length === 0 ? <Empty>No bills issued yet.</Empty> : (
            <ul>
              {data.bills.map((b) => {
                const st = invoiceState(b);
                return (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-rule py-2 text-sm">
                    <span><Link href={`/fees/invoices/${b.id}`} className="font-semibold underline">{b.invoice_no}</Link> · {b.title}</span>
                    <span>{b.status === "issued" && st.key !== "paid" ? <>{naira(Number(b.total_kobo) - Number(b.paid_kobo))} to pay of {naira(b.total_kobo)} </> : <>{naira(b.total_kobo)} </>}
                      <span className={`chip ${st.chip}`}>{st.label}</span></span>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      ) : null}

      <Section title="Class history">
        <div className="tbl-wrap max-w-full overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Session</th><th>Class</th><th>From</th><th>To</th><th>Status</th><th>Note</th></tr></thead>
            <tbody>
              {data.enrollments.map((e) => (
                <tr key={e.id}>
                  <td>{e.session}</td><td><b>{e.arm}</b></td><td>{formatDate(e.starts_on)}</td><td>{e.ends_on ? formatDate(e.ends_on) : "—"}</td>
                  <td><Chip value={e.status === "active" ? "active" : "off"} label={ENROLLMENT_STATUS_LABELS[e.status]} /></td>
                  <td className="text-sm text-muted">{e.note}</td>
                </tr>
              ))}
              {data.enrollments.length === 0 ? <tr><td colSpan={6} className="text-muted">Never placed in a class.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Status history">
        {data.history.length === 0 ? <Empty>No status changes. Admitted {formatDate(s.admitted_on)}.</Empty> : (
          <ul>
            {data.history.map((h) => (
              <li key={h.id} className="border-b border-rule py-2 text-sm">
                <b>{STUDENT_STATUS_LABELS[h.from_status ?? "active"]} → {STUDENT_STATUS_LABELS[h.to_status]}</b> on {formatDate(h.effective_on)}
                {h.destination_school ? ` · to ${h.destination_school}` : ""}{h.reason ? ` · ${h.reason}` : ""}
                <br /><span className="text-muted">Recorded by {h.recorded_by_name || "—"}, {formatDateTime(h.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {canManage ? (
        <Section title="Manage">
          <div className="grid gap-6 lg:grid-cols-2">
            {s.status === "active" ? (
              <Panel title={current ? "Move to another class arm" : "Place in a class"}>
                <ActionForm action={placeStudent} submit={current ? "Move" : "Place"} className="grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="student_id" value={s.id} />
                  <SelectField label={`Class${data.session ? ` (${data.session.name})` : ""}`} name="arm_id" options={armOptions} />
                  <Field label="From" name="on" type="date" defaultValue={today} required />
                  <Field label="Note" name="note" placeholder="e.g. Moved to balance class sizes" />
                </ActionForm>
              </Panel>
            ) : (
              <Panel title="Re-admit">
                <ActionForm action={readmitStudent} submit="Re-admit" className="grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="student_id" value={s.id} />
                  <SelectField label="Class" name="arm_id" options={armOptions} />
                  <Field label="From" name="on" type="date" defaultValue={today} required />
                  <Field label="Reason" name="reason" required />
                </ActionForm>
              </Panel>
            )}
            {s.status === "active" ? (
              <Panel title="Transfer, withdraw or graduate">
                <ActionForm action={changeStudentStatus} submit="Change status" buttonClass="btn btn-danger"
                  confirm={`Change ${s.first_name}'s status? Their records are kept, but they leave their class.`} className="grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="student_id" value={s.id} />
                  <SelectField label="New status" name="to" options={[
                    { value: "transferred", label: "Transferred to another school" },
                    { value: "withdrawn", label: "Withdrawn" },
                    { value: "graduated", label: "Graduated" },
                  ]} />
                  <Field label="Effective date" name="on" type="date" defaultValue={today} required />
                  <Field label="Reason" name="reason" />
                  <Field label="New school (for transfers)" name="destination" />
                </ActionForm>
              </Panel>
            ) : null}
            <Panel title="Photo">
              <ActionForm action={uploadPhoto} submit="Upload photo" className="grid gap-3">
                <input type="hidden" name="student_id" value={s.id} />
                <div>
                  <label htmlFor="photo" className="label">JPEG, PNG or WebP, up to 512 KB</label>
                  <input id="photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" required className="input py-2" />
                </div>
              </ActionForm>
            </Panel>
            <Panel title="Edit details">
              <ActionForm action={updateStudent} submit="Save details" resetOnSuccess={false} className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="student_id" value={s.id} />
                <Field label="First name" name="first_name" defaultValue={s.first_name} required />
                <Field label="Middle name" name="middle_name" defaultValue={s.middle_name} />
                <Field label="Surname" name="last_name" defaultValue={s.last_name} required />
                <SelectField label="Gender" name="gender" defaultValue={s.gender} options={[{ value: "female", label: "Female" }, { value: "male", label: "Male" }]} />
                <Field label="Date of birth" name="date_of_birth" type="date" defaultValue={s.date_of_birth ?? ""} required={!!s.date_of_birth} />
                <Field label="Admission date" name="admitted_on" type="date" defaultValue={s.admitted_on} required />
                <Field label="State of origin" name="state_of_origin" defaultValue={s.state_of_origin} />
                <Field label="LGA" name="lga" defaultValue={s.lga} />
                <Field label="Nationality" name="nationality" defaultValue={s.nationality} />
                <Field label="Religion" name="religion" defaultValue={s.religion} />
                <SelectField label="Blood group" name="blood_group" required={false} defaultValue={s.blood_group ?? ""} options={[{ value: "", label: "Not known" }, ...BLOOD_GROUPS.map((b) => ({ value: b, label: b }))]} />
                <SelectField label="Genotype" name="genotype" required={false} defaultValue={s.genotype ?? ""} options={[{ value: "", label: "Not known" }, ...GENOTYPES.map((b) => ({ value: b, label: b }))]} />
                <Field label="Address" name="address" defaultValue={s.address} />
                <TextArea label="Medical notes" name="medical_notes" defaultValue={s.medical_notes} rows={2} />
              </ActionForm>
            </Panel>
          </div>
        </Section>
      ) : null}
    </>
  );
}

function Dt({ children }: { children: React.ReactNode }) {
  return <dt className="text-muted">{children}</dt>;
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-rule p-4">
      <h3 className="mb-3 text-lg">{title}</h3>
      {children}
    </div>
  );
}
