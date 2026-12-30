-- ============================================================================
-- Termly migration 0016: fee reminders
-- ----------------------------------------------------------------------------
-- A fee reminder is an announcement to the parents of chosen pupils who still
-- owe. Administrators could already send one; this lets the bursar send them
-- too, without giving the bursar any other announcement rights:
--   * announcements.kind marks a fee reminder ('fee_reminder');
--   * a bursar may create, publish and withdraw only their own fee reminders;
--   * publishing a fee reminder checks, at that moment, that every pupil it is
--     for is current and still owes on an issued bill, so it cannot be used to
--     message other parents.
-- ============================================================================

alter table announcements add column kind text not null default 'general'
  check (kind in ('general', 'fee_reminder'));
alter table announcements add constraint announcements_fee_reminder_students
  check (kind = 'general' or audience = 'students');

-- The kind of a published announcement cannot change either.
create or replace function app.announcements_guard() returns trigger
language plpgsql as $$
begin
  if old.status <> 'draft' and (new.title, new.body, new.audience, new.channels, new.school_id, new.published_at, new.kind)
       is distinct from (old.title, old.body, old.audience, old.channels, old.school_id, old.published_at, old.kind) then
    raise exception 'A published announcement cannot be edited; withdraw it and publish a new one' using errcode = '42501';
  end if;
  if current_user = 'sms_app' and new.status is distinct from old.status then
    raise exception 'Publish or withdraw through the app' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function app.check_announcement_rights(p_ann bigint) returns announcements
language plpgsql stable security definer set search_path = public, app as $$
declare a announcements; v_school bigint := app.current_school_id(); mine bigint[];
begin
  if v_school is null then raise exception 'Not signed in to a school' using errcode = '42501'; end if;
  perform app.require_feature(v_school, 'messaging');
  select * into a from announcements where id = p_ann and school_id = v_school;
  if not found then raise exception 'Announcement not found' using errcode = 'P0002'; end if;
  if app.is_school_admin() then return a; end if;
  -- A bursar may send fee reminders (only), and only their own.
  if a.kind = 'fee_reminder' and app.has_school_role('bursar') then
    perform app.require_feature(v_school, 'finance');
    if a.created_by is distinct from app.current_user_id() then
      raise exception 'You can only send your own fee reminders' using errcode = '42501';
    end if;
    return a;
  end if;
  if not app.has_school_role('teacher') then
    raise exception 'Only administrators and class teachers can send announcements' using errcode = '42501';
  end if;
  if a.created_by is distinct from app.current_user_id() then
    raise exception 'You can only send your own announcements' using errcode = '42501';
  end if;
  mine := app.my_class_arm_ids();
  if a.audience <> 'classes' or not exists (select 1 from announcement_targets where announcement_id = a.id)
     or exists (select 1 from announcement_targets t where t.announcement_id = a.id
                 and (t.class_arm_id is null or not t.class_arm_id = any (mine))) then
    raise exception 'A class teacher can only send announcements to the parents of their own classes' using errcode = '42501';
  end if;
  return a;
end $$;

create or replace function app.publish_announcement(p_ann bigint)
returns table (recipients int, not_configured int, no_address int)
language plpgsql security definer set search_path = public, app as $$
declare a announcements := app.check_announcement_rights(p_ann); v_ch text; v_rec int; v_nc int; v_na int;
begin
  if a.status <> 'draft' then raise exception 'This announcement has already been published' using errcode = '22023'; end if;
  if a.audience in ('classes','students') and not exists (select 1 from announcement_targets where announcement_id = a.id) then
    raise exception 'Choose at least one class or student' using errcode = '22023';
  end if;
  -- A fee reminder goes only to the parents of current pupils who still owe, checked now.
  if a.kind = 'fee_reminder' then
    perform app.require_feature(a.school_id, 'finance');
    if a.audience <> 'students' or exists (
      select 1 from announcement_targets t where t.announcement_id = a.id
        and (t.student_id is null or not exists (
          select 1 from invoices i join students s on s.id = i.student_id
          where i.student_id = t.student_id and i.school_id = a.school_id and s.status = 'active'
            and i.status = 'issued' and i.paid_kobo < i.total_kobo))) then
      raise exception 'A fee reminder can only go to the parents of current pupils who owe' using errcode = '22023';
    end if;
  end if;

  -- Parents: guardians with a sign-in whose children are current and in the audience.
  if a.audience in ('everyone','all_parents','classes','students') then
    insert into announcement_recipients(school_id, announcement_id, user_id, role, reason)
    select a.school_id, a.id, g.user_id, 'parent',
           'Parent of ' || string_agg(distinct s.first_name || ' ' || s.last_name || coalesce(' (' || c.name || ' ' || ar.name || ')', ''), ', ')
    from guardians g
    join memberships m on m.user_id = g.user_id and m.school_id = a.school_id and m.role = 'parent' and m.status = 'active'
    join student_guardians sg on sg.guardian_id = g.id
    join students s on s.id = sg.student_id and s.status = 'active'
    left join enrollments e on e.student_id = s.id and e.status = 'active'
    left join class_arms ar on ar.id = e.class_arm_id left join classes c on c.id = ar.class_id
    where g.school_id = a.school_id and g.user_id is not null
      and (a.audience in ('everyone','all_parents')
           or (a.audience = 'classes' and e.class_arm_id in (select class_arm_id from announcement_targets where announcement_id = a.id))
           or (a.audience = 'students' and s.id in (select student_id from announcement_targets where announcement_id = a.id)))
    group by g.user_id
    on conflict (announcement_id, user_id) do nothing;
  end if;

  -- Staff with a sign-in.
  if a.audience in ('everyone','all_staff') then
    insert into announcement_recipients(school_id, announcement_id, user_id, role, reason)
    select a.school_id, a.id, m.user_id, m.role, 'Staff'
    from memberships m where m.school_id = a.school_id and m.status = 'active' and m.role in ('school_admin','bursar','teacher')
    on conflict (announcement_id, user_id) do nothing;
  end if;

  select count(*) into v_rec from announcement_recipients where announcement_id = a.id;
  if v_rec = 0 then raise exception 'Nobody with a sign-in is in this audience, so there is no one to send it to' using errcode = '22023'; end if;

  -- Outside channels: never sent here. Without a connected provider the
  -- delivery is recorded as not configured.
  foreach v_ch in array a.channels loop
    continue when v_ch = 'in_app';
    -- The address: the sign-in's own, else the school's guardian or staff record.
    insert into notification_deliveries(school_id, announcement_id, recipient_id, channel, address, status, provider)
    select x.school_id, x.announcement_id, x.recipient_id, v_ch, x.address,
           case when x.address = '' then 'no_address' when x.provider is not null then 'queued' else 'not_configured' end,
           x.provider
    from (
      select a.school_id, a.id as announcement_id, r.id as recipient_id,
             coalesce(case v_ch when 'email' then coalesce(u.email::text, g.email::text, st.email::text)
                                else coalesce(u.phone, g.phone, st.phone) end, '') as address,
             (select p.provider from messaging_providers p
               where p.school_id = a.school_id and p.channel = v_ch and p.status = 'active') as provider
      from announcement_recipients r
      join users u on u.id = r.user_id
      left join guardians g on g.school_id = a.school_id and g.user_id = r.user_id
      left join staff st on st.school_id = a.school_id and st.user_id = r.user_id
      where r.announcement_id = a.id
    ) x;
  end loop;

  update announcements set status = 'published', published_at = now(), published_by = app.current_user_id(),
         published_by_name = app.actor_name()
  where id = a.id;
  -- (the status change above is made by the owner, so the app-role guard does not block it)

  select count(*) filter (where status = 'not_configured'), count(*) filter (where status = 'no_address')
  into v_nc, v_na from notification_deliveries where announcement_id = a.id;
  return query select v_rec, v_nc, v_na;
end $$;

-- Drafts: administrators; teachers for their own class notices; bursars for their own fee reminders.
drop policy announcements_insert on announcements;
create policy announcements_insert on announcements for insert
  with check (school_id = (select app.current_school_id()) and status = 'draft'
              and created_by = (select app.current_user_id())
              and ((select app.is_school_admin())
                   or ((select app.has_school_role('teacher')) and audience = 'classes' and kind = 'general')
                   or ((select app.has_school_role('bursar')) and kind = 'fee_reminder' and audience = 'students')));

-- Targets: a bursar may add pupils only to their own fee-reminder drafts
-- (publishing then checks that every one of them still owes).
drop policy announcement_targets_write on announcement_targets;
create policy announcement_targets_write on announcement_targets for all
  using (school_id = (select app.current_school_id())
         and announcement_id in (select id from announcements where status = 'draft'))
  with check (school_id = (select app.current_school_id())
              and announcement_id in (select id from announcements where status = 'draft')
              and ((select app.is_school_admin())
                   or class_arm_id = any ((select app.my_class_arm_ids())::bigint[])
                   or (student_id is not null and (select app.has_school_role('bursar'))
                       and announcement_id in (select id from announcements
                                               where kind = 'fee_reminder' and created_by = (select app.current_user_id())))));
