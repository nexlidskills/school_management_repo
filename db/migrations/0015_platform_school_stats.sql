-- Counts per school for the platform team: how big each school is and how much
-- it uses Termly. Numbers only: no names, no money, no student records.

create or replace function app.platform_school_stats()
returns table (
  school_id bigint,
  current_term text,
  students_active int, students_left int, students_new_this_term int,
  classes int, subjects int,
  staff_records int, admins int, bursars int, teachers int,
  parent_accounts int, guardians int, guardians_with_sign_in int, families int,
  users_active_7d int, last_activity timestamptz,
  registers_this_term int, results_published_this_term int, report_cards_published int,
  bills_this_term int, payments_this_term int, fee_setup_this_term int,
  announcements_published int, has_logo boolean, phones_with_notifications int
)
language plpgsql stable security definer set search_path = public, app as $$
begin
  if not app.is_platform_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  with t as (
    select distinct on (te.school_id) te.school_id, te.id, te.starts_on, te.name || ', ' || ss.name as label
    from terms te join academic_sessions ss on ss.id = te.session_id
    where te.status = 'active' order by te.school_id, te.starts_on desc
  )
  select s.id, t.label,
    (select count(*) from students x where x.school_id = s.id and x.status = 'active')::int,
    (select count(*) from students x where x.school_id = s.id and x.status <> 'active')::int,
    (select count(*) from students x where x.school_id = s.id and x.status = 'active' and t.starts_on is not null and x.admitted_on >= t.starts_on)::int,
    (select count(*) from class_arms x where x.school_id = s.id)::int,
    (select count(*) from subjects x where x.school_id = s.id and x.status = 'active')::int,
    (select count(*) from staff x where x.school_id = s.id and x.status = 'active')::int,
    (select count(*) from memberships m where m.school_id = s.id and m.status = 'active' and m.role = 'school_admin')::int,
    (select count(*) from memberships m where m.school_id = s.id and m.status = 'active' and m.role = 'bursar')::int,
    (select count(*) from memberships m where m.school_id = s.id and m.status = 'active' and m.role = 'teacher')::int,
    (select count(*) from memberships m where m.school_id = s.id and m.status = 'active' and m.role = 'parent')::int,
    (select count(*) from guardians g where g.school_id = s.id)::int,
    (select count(*) from guardians g where g.school_id = s.id and g.user_id is not null)::int,
    (select count(*) from families f where f.school_id = s.id)::int,
    (select count(distinct se.user_id) from sessions se join memberships m on m.id = se.membership_id
      where m.school_id = s.id and se.last_seen_at > now() - interval '7 days')::int,
    (select max(se.last_seen_at) from sessions se join memberships m on m.id = se.membership_id where m.school_id = s.id),
    (select count(*) from attendance_registers r where r.school_id = s.id and r.term_id = t.id)::int,
    (select count(*) from class_result_batches b where b.school_id = s.id and b.term_id = t.id and b.status = 'published')::int,
    (select count(*) from report_cards rc where rc.school_id = s.id and rc.published_at is not null and not rc.withdrawn)::int,
    (select count(*) from invoices i where i.school_id = s.id and i.term_id = t.id)::int,
    (select count(*) from payments p where p.school_id = s.id and t.starts_on is not null and p.received_on >= t.starts_on)::int,
    (select count(*) from fee_schedules fs where fs.school_id = s.id and fs.term_id = t.id)::int,
    (select count(*) from announcements a where a.school_id = s.id and a.status = 'published')::int,
    exists (select 1 from school_logos l where l.school_id = s.id),
    (select count(*) from push_subscriptions ps where ps.school_id = s.id)::int
  from schools s left join t on t.school_id = s.id;
end $$;

revoke execute on function app.platform_school_stats() from public;
grant execute on function app.platform_school_stats() to sms_app;
