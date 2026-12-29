/**
 * Phase 2 demo data: holidays, class registers and staff attendance for
 * Greenfield's first term of 2026/2027 (14 Sept to 18 Dec 2026).
 * Called by seed.ts inside its transaction, as the OWNER role. The marks are
 * pseudo-random but repeatable, with two students below the 75% flag and two
 * classes whose register for the last day was not taken.
 */
import type { Client } from "pg";
import { demo, lit, person } from "./demo-config";

export async function seedAttendance(c: Client, school: number, users: Map<string, number>) {
  const admin = users.get("principal@greenfield.example")!;
  const tobi = person("Tobi", "Adewale");   // the pupil with poor attendance
  const { rows: [term] } = await c.query<{ id: number; starts_on: string; ends_on: string }>(
    `select t.id, t.starts_on, t.ends_on from terms t where t.school_id = $1 and t.status = 'active'`, [school]);

  await c.query(
    `insert into school_holidays(school_id, name, starts_on, ends_on, created_by) values
       ($1, 'Independence Day', '2026-10-01', '2026-10-01', $2),
       ($1, 'Mid-term break', '2026-10-26', '2026-10-30', $2),
       ($1, ${lit(demo.profile === "islamic" ? "End-of-term holiday" : "Christmas and New Year")}, '2026-12-21', '2027-01-08', $2)`,
    [school, admin],
  );

  // School days of the term so far: weekdays, not holidays, not in the future.
  const days = `
    select d::date as day from generate_series($2::date, least($3::date, app.today_lagos()), interval '1 day') d
    where extract(isodow from d) < 6
      and not exists (select 1 from school_holidays h where h.school_id = $1 and d::date between h.starts_on and h.ends_on)`;

  // One register per arm per school day for arms with students that day.
  // The last day's register was not taken for SS 2 A and Primary 4 A.
  await c.query(
    `insert into attendance_registers(school_id, term_id, class_arm_id, taken_on, taken_by, taken_by_name, created_at, updated_at)
     select $1, $4, a.id, dd.day, coalesce(u.id, $5), coalesce(u.full_name, ${lit(demo.principalName)}),
            (dd.day + time '08:20') at time zone 'Africa/Lagos', (dd.day + time '08:20') at time zone 'Africa/Lagos'
     from (${days}) dd
     cross join class_arms a
     join classes c on c.id = a.class_id
     left join class_teacher_assignments ct on ct.class_arm_id = a.id
       and ct.session_id = (select session_id from terms where id = $4)
     left join staff st on st.id = ct.staff_id
     left join users u on u.id = st.user_id
     where a.school_id = $1
       and exists (select 1 from enrollments e where e.class_arm_id = a.id
                     and e.starts_on <= dd.day and (e.ends_on is null or e.ends_on > dd.day))
       and not (dd.day = $3::date and c.name || ' ' || a.name in ('SS 2 A', 'Primary 4 A'))`,
    [school, term.starts_on, term.ends_on, term.id, admin],
  );

  // Marks. h is a repeatable number 0-99 per student and day.
  await c.query(
    `insert into attendance_records(school_id, register_id, student_id, status, note, updated_by)
     select $1, r.id, e.student_id,
            case
              when s.first_name = ${lit(tobi[0])} and s.last_name = ${lit(tobi[1])} then
                case when h < 42 then 'absent' when h < 50 then 'late' when h < 52 then 'excused' else 'present' end
              when s.first_name = ${lit(person("Ifeoma", "Nwachukwu")[0])} then
                case when h < 36 then 'absent' when h < 40 then 'late' else 'present' end
              else
                case when h < 4 then 'absent' when h < 9 then 'late' when h < 10 then 'excused' else 'present' end
            end,
            case
              when s.first_name = ${lit(tobi[0])} and s.last_name = ${lit(tobi[1])} and h < 42 then 'No explanation given'
              when h between 9 and 9 then 'Hospital appointment'
              else ''
            end,
            r.taken_by
     from attendance_registers r
     join enrollments e on e.class_arm_id = r.class_arm_id
       and e.starts_on <= r.taken_on and (e.ends_on is null or e.ends_on > r.taken_on)
     join students s on s.id = e.student_id
     cross join lateral (select abs(hashtext(e.student_id::text || r.taken_on::text)) % 100 as h) x
     where r.school_id = $1 and r.term_id = $2`,
    [school, term.id],
  );

  // Staff attendance, recorded by the principal.
  await c.query(
    `insert into staff_attendance(school_id, term_id, staff_id, taken_on, status, note, recorded_by)
     select $1, $4, st.id, dd.day,
            case when h < 3 then 'absent' when h < 10 then 'late' when h < 12 then 'excused' else 'present' end,
            case when h between 10 and 11 then 'Official assignment' else '' end,
            $5
     from (${days}) dd
     cross join staff st
     cross join lateral (select abs(hashtext('staff' || st.id::text || dd.day::text)) % 100 as h) x
     where st.school_id = $1 and st.status <> 'exited'
       and (st.employed_on is null or st.employed_on <= dd.day)`,
    [school, term.starts_on, term.ends_on, term.id, admin],
  );
}
