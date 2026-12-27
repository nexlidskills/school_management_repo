-- 1. Bursars look after student records with the school administrators.
-- 2. Class teachers send their class list for approval; an administrator or
--    bursar approves it, and only then are the students created.

-- ---------------------------------------------------------------------------
-- Who may change student records: school administrators and bursars
-- ---------------------------------------------------------------------------
create or replace function app.can_manage_students() returns boolean
language sql stable as $$ select app.has_any_school_role(array['school_admin','bursar']) $$;

do $$
declare t text;
begin
  foreach t in array array['student_photos','student_guardians','emergency_contacts','previous_schools',
                           'enrollments','student_status_history'] loop
    execute format('drop policy %I on %I', t || '_insert', t);
    execute format('drop policy %I on %I', t || '_update', t);
    execute format('drop policy %I on %I', t || '_delete', t);
    execute format('create policy %I on %I for insert with check (school_id = (select app.current_school_id()) and app.can_manage_students())', t || '_insert', t);
    execute format('create policy %I on %I for update using (school_id = (select app.current_school_id()) and app.can_manage_students()) with check (school_id = (select app.current_school_id()) and app.can_manage_students())', t || '_update', t);
    execute format('create policy %I on %I for delete using (school_id = (select app.current_school_id()) and app.can_manage_students())', t || '_delete', t);
  end loop;
  foreach t in array array['students','guardians','families'] loop
    execute format('drop policy %I on %I', t || '_insert', t);
    execute format('drop policy %I on %I', t || '_update', t);
    execute format('create policy %I on %I for insert with check (school_id = (select app.current_school_id()) and app.can_manage_students())', t || '_insert', t);
    execute format('create policy %I on %I for update using (school_id = (select app.current_school_id()) and app.can_manage_students()) with check (school_id = (select app.current_school_id()) and app.can_manage_students())', t || '_update', t);
  end loop;
end $$;

create or replace function app.change_student_status(p_student bigint, p_to text, p_on date, p_reason text, p_destination text)
returns void language plpgsql security invoker set search_path = public, app as $$
declare s students; v_name text;
begin
  if not app.can_manage_students() then
    raise exception 'Only a school administrator or bursar can change a student''s status' using errcode = '42501';
  end if;
  if p_to not in ('active','transferred','withdrawn','graduated') then
    raise exception 'Unknown status %', p_to using errcode = '22023';
  end if;
  select * into s from students where id = p_student and school_id = app.current_school_id() for update;
  if not found then raise exception 'Student not found' using errcode = 'P0002'; end if;
  if s.status = p_to then raise exception 'The student is already %', p_to using errcode = '22023'; end if;
  if p_to <> 'active' and length(trim(coalesce(p_reason, ''))) < 3 and p_to <> 'graduated' then
    raise exception 'Give a reason' using errcode = '22023';
  end if;
  if p_on is null or p_on < s.admitted_on then
    raise exception 'The date must be on or after the admission date' using errcode = '22023';
  end if;
  if p_to <> 'active' then
    update enrollments set status = 'left', ends_on = greatest(p_on, starts_on), note = left(coalesce(p_reason, ''), 200)
     where student_id = s.id and status = 'active';
  end if;
  perform set_config('app.status_change', 'on', true);
  update students set status = p_to, status_changed_on = p_on where id = s.id;
  perform set_config('app.status_change', '', true);
  select full_name into v_name from users where id = app.current_user_id();
  insert into student_status_history(school_id, student_id, from_status, to_status, effective_on, reason,
                                     destination_school, recorded_by, recorded_by_name)
  values (s.school_id, s.id, s.status, p_to, p_on, coalesce(p_reason, ''), coalesce(p_destination, ''),
          app.current_user_id(), coalesce(v_name, ''));
end $$;

-- Admission numbers: administrators and bursars. Staff numbers: administrators only.
create or replace function app.next_number(p_kind text, p_year int) returns text
language plpgsql security definer set search_path = public, app as $$
declare v_school bigint := app.current_school_id(); v_code text; v_n int;
begin
  if v_school is null or not (app.is_school_admin() or (p_kind = 'admission' and app.can_manage_students())) then
    raise exception 'Only a school administrator can issue numbers' using errcode = '42501';
  end if;
  select short_code into v_code from schools where id = v_school;
  insert into number_sequences(school_id, kind, year, last_value) values (v_school, p_kind, p_year, 1)
  on conflict (school_id, kind, year) do update set last_value = number_sequences.last_value + 1
  returning last_value into v_n;
  if p_kind = 'staff' then return v_code || '/STF/' || lpad(v_n::text, 4, '0'); end if;
  return v_code || '/' || p_year || '/' || lpad(v_n::text, 4, '0');
end $$;

-- ---------------------------------------------------------------------------
-- Class lists sent by class teachers, waiting for approval
-- ---------------------------------------------------------------------------
create table class_list_submissions (
  id                 bigint generated by default as identity primary key,
  school_id          bigint not null references schools(id) on delete restrict,
  session_id         bigint not null,
  class_arm_id       bigint not null,
  status             text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  rows               jsonb not null check (jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) between 1 and 400),
  student_count      int not null check (student_count between 1 and 400),
  source             text not null default '' check (length(source) <= 300),
  note               text not null default '' check (length(note) <= 500),
  submitted_by       bigint not null references users(id),
  submitted_by_name  text not null default '',
  reviewed_by        bigint references users(id),
  reviewed_by_name   text not null default '',
  reviewed_at        timestamptz,
  review_note        text not null default '' check (length(review_note) <= 500),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  foreign key (school_id, session_id) references academic_sessions(school_id, id) on delete restrict,
  foreign key (school_id, class_arm_id) references class_arms(school_id, id) on delete restrict
);
create index class_list_submissions_idx on class_list_submissions(school_id, status, created_at desc);
create index class_list_submissions_arm_idx on class_list_submissions(class_arm_id);
create index class_list_submissions_session_idx on class_list_submissions(session_id);

-- The list belongs to one class; a decided list never changes again; the
-- reviewer is recorded by the database, not by the app.
create or replace function app.class_list_guard() returns trigger
language plpgsql as $$
declare v_name text;
begin
  if exists (select 1 from jsonb_array_elements(new.rows) e where (e->>'arm_id') is distinct from new.class_arm_id::text) then
    raise exception 'Every student in a class list must be in that class' using errcode = '23514';
  end if;
  new.student_count := jsonb_array_length(new.rows);
  new.updated_at := now();
  if tg_op = 'INSERT' then
    if new.status <> 'pending' then raise exception 'A new class list waits for approval' using errcode = '42501'; end if;
    new.submitted_by := app.current_user_id();
    select full_name into v_name from users where id = new.submitted_by;
    new.submitted_by_name := coalesce(v_name, '');
    new.reviewed_by := null; new.reviewed_by_name := ''; new.reviewed_at := null; new.review_note := '';
    return new;
  end if;
  if old.status <> 'pending' then
    raise exception 'This class list has already been %', old.status using errcode = '42501';
  end if;
  if new.class_arm_id <> old.class_arm_id or new.session_id <> old.session_id or new.submitted_by <> old.submitted_by
     or new.submitted_by_name <> old.submitted_by_name or new.created_at <> old.created_at then
    raise exception 'The class of a class list cannot be changed' using errcode = '42501';
  end if;
  if new.status in ('approved','rejected') then
    if current_user = 'sms_app' and not app.can_manage_students() then
      raise exception 'Only a school administrator or bursar can approve a class list' using errcode = '42501';
    end if;
    new.reviewed_by := app.current_user_id();
    select full_name into v_name from users where id = new.reviewed_by;
    new.reviewed_by_name := coalesce(v_name, '');
    new.reviewed_at := now();
  elsif new.status = 'withdrawn' then
    if current_user = 'sms_app' and app.current_user_id() is distinct from old.submitted_by then
      raise exception 'Only the person who sent a class list can withdraw it' using errcode = '42501';
    end if;
    new.reviewed_by := old.reviewed_by; new.reviewed_by_name := old.reviewed_by_name; new.reviewed_at := now();
  else
    new.reviewed_by := old.reviewed_by; new.reviewed_by_name := old.reviewed_by_name;
    new.reviewed_at := old.reviewed_at; new.review_note := old.review_note;
  end if;
  return new;
end $$;
create trigger class_list_guard before insert or update on class_list_submissions
  for each row execute function app.class_list_guard();
create trigger class_list_no_delete before delete on class_list_submissions
  for each row execute function app.history_immutable();

alter table class_list_submissions enable row level security;
-- Administrators and bursars see every list; a teacher sees the lists they sent
-- and those of a class they are class teacher of this session.
create policy class_list_select on class_list_submissions for select
  using (school_id = (select app.current_school_id())
         and ((select app.can_manage_students()) or submitted_by = (select app.current_user_id())
              or class_arm_id = any ((select app.my_class_arm_ids())::bigint[])));
-- A class teacher sends a list for their own class in the current session; administrators and bursars for any class.
create policy class_list_insert on class_list_submissions for insert
  with check (school_id = (select app.current_school_id())
              and ((select app.can_manage_students())
                   or (class_arm_id = any ((select app.my_class_arm_ids())::bigint[])
                       and session_id = (select id from academic_sessions where school_id = (select app.current_school_id()) and status = 'active'))));
-- The sender corrects or withdraws a waiting list; administrators and bursars correct, approve or reject.
create policy class_list_update on class_list_submissions for update
  using (school_id = (select app.current_school_id()) and status = 'pending'
         and ((select app.can_manage_students()) or submitted_by = (select app.current_user_id())))
  with check (school_id = (select app.current_school_id())
              and ((select app.can_manage_students())
                   or (submitted_by = (select app.current_user_id()) and status in ('pending','withdrawn')
                       and class_arm_id = any ((select app.my_class_arm_ids())::bigint[]))));

grant select, insert, update on class_list_submissions to sms_app;
grant execute on function app.can_manage_students() to sms_app;
revoke execute on function app.can_manage_students() from public;
revoke execute on function app.class_list_guard() from public;
