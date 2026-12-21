-- ============================================================================
-- Termly migration 0002: academic structure, staff, students and admissions
-- ----------------------------------------------------------------------------
-- Sessions with exactly three terms, classes and arms, subjects, subjects per
-- class, class and subject teachers, staff records, families and guardians,
-- students with admission numbers, enrolments and status history.
--
-- Rules every table here follows:
--   * school_id on every row, Row-Level Security compares it with
--     app.current_school_id();
--   * references to other school rows are composite foreign keys
--     (school_id, x_id), so a row can never point at another school's row;
--   * inserts are refused when the school's plan lacks the "academics" feature;
--   * history (students, enrolments, status history, employment history) can
--     never be deleted by the application.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Role helpers
-- ---------------------------------------------------------------------------
create or replace function app.has_any_school_role(p_roles text[]) returns boolean
language sql stable security definer set search_path = public, app as $$
  select exists (
    select 1 from memberships m
    where m.school_id = app.current_school_id()
      and m.user_id = app.setting_uuid('app.user_id')
      and m.role = any(p_roles) and m.status = 'active')
$$;

create or replace function app.is_school_admin() returns boolean
language sql stable as $$ select app.has_school_role('school_admin') $$;

-- ---------------------------------------------------------------------------
-- Number sequences (admission numbers, staff numbers). One row per school,
-- kind and year; the row lock makes concurrent admissions safe and gap-free.
-- ---------------------------------------------------------------------------
create table number_sequences (
  school_id   uuid not null references schools(id) on delete restrict,
  kind        text not null check (kind in ('admission','staff')),
  year        int  not null check (year = 0 or year between 1990 and 2200),   -- 0 = numbers that do not restart yearly
  last_value  int  not null default 0 check (last_value >= 0),
  primary key (school_id, kind, year)
);

-- ---------------------------------------------------------------------------
-- Academic sessions and terms
-- ---------------------------------------------------------------------------
create table academic_sessions (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references schools(id) on delete restrict,
  name        text not null check (name ~ '^[0-9]{4}/[0-9]{4}$'),
  starts_on   date not null,
  ends_on     date not null,
  status      text not null default 'planned' check (status in ('planned','active','closed')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (ends_on > starts_on),
  check (split_part(name, '/', 2)::int = split_part(name, '/', 1)::int + 1),
  unique (school_id, name),
  unique (school_id, id)
);
create unique index academic_sessions_one_active on academic_sessions(school_id) where status = 'active';

create table terms (
  id                   uuid primary key default gen_random_uuid(),
  school_id            uuid not null,
  session_id           uuid not null,
  ordinal              int  not null check (ordinal between 1 and 3),
  name                 text not null generated always as (
                         case ordinal when 1 then 'First term' when 2 then 'Second term' else 'Third term' end) stored,
  starts_on            date not null,
  ends_on              date not null,
  next_term_begins_on  date,
  status               text not null default 'planned' check (status in ('planned','active','closed')),
  closed_at            timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (ends_on > starts_on),
  check (next_term_begins_on is null or next_term_begins_on > ends_on),
  foreign key (school_id, session_id) references academic_sessions(school_id, id) on delete restrict,
  unique (session_id, ordinal),
  unique (school_id, id)
);
create unique index terms_one_active on terms(school_id) where status = 'active';

-- Term dates must sit inside the session and follow each other in order.
create or replace function app.terms_check_dates() returns trigger
language plpgsql as $$
declare s academic_sessions; prev terms; nxt terms;
        v_label text := (array['first','second','third'])[new.ordinal] || ' term';
begin
  select * into s from academic_sessions where id = new.session_id;
  if new.starts_on < s.starts_on or new.ends_on > s.ends_on then
    raise exception 'Term dates must fall within the session (% to %)', s.starts_on, s.ends_on using errcode = '23514';
  end if;
  select * into prev from terms where session_id = new.session_id and ordinal = new.ordinal - 1;
  if found and new.starts_on <= prev.ends_on then
    raise exception 'The % must start after the previous term ends', v_label using errcode = '23514';
  end if;
  select * into nxt from terms where session_id = new.session_id and ordinal = new.ordinal + 1;
  if found and new.ends_on >= nxt.starts_on then
    raise exception 'The % must end before the next term starts', v_label using errcode = '23514';
  end if;
  return new;
end $$;
create trigger terms_check_dates before insert or update of starts_on, ends_on on terms
  for each row execute function app.terms_check_dates();

-- Every session has exactly three terms, checked when the transaction commits.
create or replace function app.session_has_three_terms() returns trigger
language plpgsql as $$
declare v_session uuid; n int;
begin
  if tg_table_name = 'academic_sessions' then v_session := new.id;
  else v_session := (to_jsonb(new) ->> 'session_id')::uuid; end if;
  if not exists (select 1 from academic_sessions where id = v_session) then return null; end if;
  select count(*) into n from terms where session_id = v_session;
  if n <> 3 then
    raise exception 'A session must have exactly three terms (found %)', n using errcode = '23514';
  end if;
  return null;
end $$;
create constraint trigger academic_sessions_three_terms after insert on academic_sessions
  deferrable initially deferred for each row execute function app.session_has_three_terms();
create constraint trigger terms_three_terms after insert or update of session_id on terms
  deferrable initially deferred for each row execute function app.session_has_three_terms();

-- Makes one term the current term: closes any other active term and session,
-- and activates the term's session. Only school administrators.
create or replace function app.activate_term(p_term uuid) returns void
language plpgsql security invoker set search_path = public, app as $$
declare t terms;
begin
  if not app.is_school_admin() then
    raise exception 'Only a school administrator can change the current term' using errcode = '42501';
  end if;
  select * into t from terms where id = p_term and school_id = app.current_school_id() for update;
  if not found then raise exception 'Term not found' using errcode = 'P0002'; end if;
  update terms set status = 'closed', closed_at = now()
   where school_id = t.school_id and status = 'active' and id <> t.id;
  update academic_sessions set status = 'closed'
   where school_id = t.school_id and status = 'active' and id <> t.session_id;
  update academic_sessions set status = 'active' where id = t.session_id and status <> 'active';
  update terms set status = 'active', closed_at = null where id = t.id;
end $$;

-- ---------------------------------------------------------------------------
-- Classes, arms and subjects
-- ---------------------------------------------------------------------------
create table classes (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references schools(id) on delete restrict,
  name           text not null check (length(trim(name)) between 2 and 40),
  level          text not null check (level in ('nursery','primary','junior_secondary','senior_secondary')),
  sort_order     int  not null default 0,
  next_class_id  uuid,
  is_terminal    boolean not null default false,       -- leavers graduate from this class (e.g. SS 3, Primary 6)
  status         text not null default 'active' check (status in ('active','archived')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (school_id, name),
  unique (school_id, id),
  foreign key (school_id, next_class_id) references classes(school_id, id) on delete restrict,
  check (next_class_id is null or next_class_id <> id),
  check (not (is_terminal and next_class_id is not null))
);

-- A class's level must be one the school offers.
create or replace function app.classes_check_level() returns trigger
language plpgsql security definer set search_path = public, app as $$
begin
  if not exists (select 1 from schools s where s.id = new.school_id and new.level = any(s.levels)) then
    raise exception 'This school does not offer the % level', replace(new.level, '_', ' ') using errcode = '23514';
  end if;
  return new;
end $$;
create trigger classes_check_level before insert or update of level on classes
  for each row execute function app.classes_check_level();

create table class_arms (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null,
  class_id    uuid not null,
  name        text not null check (length(trim(name)) between 1 and 20),
  capacity    int check (capacity is null or capacity between 1 and 200),
  status      text not null default 'active' check (status in ('active','archived')),
  created_at  timestamptz not null default now(),
  foreign key (school_id, class_id) references classes(school_id, id) on delete restrict,
  unique (class_id, name),
  unique (school_id, id)
);

create table subjects (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references schools(id) on delete restrict,
  name        text not null check (length(trim(name)) between 2 and 80),
  code        text not null check (code ~ '^[A-Z0-9]{2,8}$'),
  status      text not null default 'active' check (status in ('active','archived')),
  created_at  timestamptz not null default now(),
  unique (school_id, name),
  unique (school_id, code),
  unique (school_id, id)
);

-- Subjects offered by a class in a session (core = every student takes it).
create table class_subjects (
  school_id   uuid not null,
  session_id  uuid not null,
  class_id    uuid not null,
  subject_id  uuid not null,
  is_core     boolean not null default true,
  primary key (session_id, class_id, subject_id),
  foreign key (school_id, session_id) references academic_sessions(school_id, id) on delete restrict,
  foreign key (school_id, class_id) references classes(school_id, id) on delete restrict,
  foreign key (school_id, subject_id) references subjects(school_id, id) on delete restrict
);

-- ---------------------------------------------------------------------------
-- Staff
-- ---------------------------------------------------------------------------
create table departments (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references schools(id) on delete restrict,
  name        text not null check (length(trim(name)) between 2 and 80),
  unique (school_id, name),
  unique (school_id, id)
);

create table positions (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references schools(id) on delete restrict,
  name        text not null check (length(trim(name)) between 2 and 80),
  unique (school_id, name),
  unique (school_id, id)
);

create table staff (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references schools(id) on delete restrict,
  staff_no         text not null check (length(trim(staff_no)) between 2 and 30),
  user_id          uuid references users(id) on delete restrict,   -- their Termly login, if any
  title            text not null default '',                        -- Mr, Mrs, Miss, Dr
  first_name       text not null check (length(trim(first_name)) >= 1),
  last_name        text not null check (length(trim(last_name)) >= 1),
  other_names      text not null default '',
  gender           text check (gender in ('male','female')),
  date_of_birth    date,
  phone            text check (phone is null or phone ~ '^\+[0-9]{8,15}$'),
  email            citext,
  address          text not null default '',
  qualification    text not null default '',
  department_id    uuid,
  position_id      uuid,
  employment_type  text not null default 'full_time'
                   check (employment_type in ('full_time','part_time','contract','volunteer')),
  employed_on      date,
  status           text not null default 'active' check (status in ('active','on_leave','exited')),
  exited_on        date,
  exit_reason      text not null default '',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (school_id, staff_no),
  unique (school_id, user_id),
  unique (school_id, id),
  foreign key (school_id, department_id) references departments(school_id, id) on delete restrict,
  foreign key (school_id, position_id) references positions(school_id, id) on delete restrict,
  check ((status = 'exited') = (exited_on is not null))
);

-- A staff login must be a non-parent member of the same school.
create or replace function app.staff_check_user() returns trigger
language plpgsql security definer set search_path = public, app as $$
begin
  if new.user_id is not null and not exists (
      select 1 from memberships m where m.school_id = new.school_id and m.user_id = new.user_id and m.role <> 'parent') then
    raise exception 'The linked login must be a staff member of this school' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger staff_check_user before insert or update of user_id on staff
  for each row execute function app.staff_check_user();

create table staff_employment_history (
  id              bigserial primary key,
  school_id       uuid not null,
  staff_id        uuid not null,
  event           text not null check (event in ('hired','position_changed','department_changed','type_changed','status_changed','exited','rejoined')),
  details         jsonb not null default '{}',
  effective_on    date not null default current_date,
  recorded_by     uuid references users(id),
  created_at      timestamptz not null default now(),
  foreign key (school_id, staff_id) references staff(school_id, id) on delete restrict
);
create index staff_history_staff_idx on staff_employment_history(staff_id, created_at);

-- Employment history is written by the database whenever a staff record changes.
create or replace function app.staff_history() returns trigger
language plpgsql as $$
declare who uuid := app.setting_uuid('app.user_id');
begin
  if tg_op = 'INSERT' then
    insert into staff_employment_history(school_id, staff_id, event, details, effective_on, recorded_by)
    values (new.school_id, new.id, 'hired',
            jsonb_build_object('position_id', new.position_id, 'department_id', new.department_id, 'employment_type', new.employment_type),
            coalesce(new.employed_on, current_date), who);
    return new;
  end if;
  if new.position_id is distinct from old.position_id then
    insert into staff_employment_history(school_id, staff_id, event, details, recorded_by)
    values (new.school_id, new.id, 'position_changed', jsonb_build_object('from', old.position_id, 'to', new.position_id), who);
  end if;
  if new.department_id is distinct from old.department_id then
    insert into staff_employment_history(school_id, staff_id, event, details, recorded_by)
    values (new.school_id, new.id, 'department_changed', jsonb_build_object('from', old.department_id, 'to', new.department_id), who);
  end if;
  if new.employment_type is distinct from old.employment_type then
    insert into staff_employment_history(school_id, staff_id, event, details, recorded_by)
    values (new.school_id, new.id, 'type_changed', jsonb_build_object('from', old.employment_type, 'to', new.employment_type), who);
  end if;
  if new.status is distinct from old.status then
    insert into staff_employment_history(school_id, staff_id, event, details, effective_on, recorded_by)
    values (new.school_id, new.id,
            case when new.status = 'exited' then 'exited' when old.status = 'exited' then 'rejoined' else 'status_changed' end,
            jsonb_build_object('from', old.status, 'to', new.status, 'reason', new.exit_reason),
            coalesce(new.exited_on, current_date), who);
  end if;
  return new;
end $$;
create trigger staff_history after insert or update on staff for each row execute function app.staff_history();

-- The staff record of the signed-in user in the current school.
create or replace function app.current_staff_id() returns uuid
language sql stable security definer set search_path = public, app as $$
  select st.id from staff st
  where st.school_id = app.current_school_id() and st.user_id = app.setting_uuid('app.user_id') and st.status <> 'exited'
$$;

-- ---------------------------------------------------------------------------
-- Class teachers and subject teachers (per session)
-- ---------------------------------------------------------------------------
create table class_teacher_assignments (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null,
  session_id    uuid not null,
  class_arm_id  uuid not null,
  staff_id      uuid not null,
  created_at    timestamptz not null default now(),
  foreign key (school_id, session_id) references academic_sessions(school_id, id) on delete restrict,
  foreign key (school_id, class_arm_id) references class_arms(school_id, id) on delete restrict,
  foreign key (school_id, staff_id) references staff(school_id, id) on delete restrict,
  unique (session_id, class_arm_id)
);

create table subject_teacher_assignments (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null,
  session_id    uuid not null,
  class_arm_id  uuid not null,
  subject_id    uuid not null,
  staff_id      uuid not null,
  created_at    timestamptz not null default now(),
  foreign key (school_id, session_id) references academic_sessions(school_id, id) on delete restrict,
  foreign key (school_id, class_arm_id) references class_arms(school_id, id) on delete restrict,
  foreign key (school_id, subject_id) references subjects(school_id, id) on delete restrict,
  foreign key (school_id, staff_id) references staff(school_id, id) on delete restrict,
  unique (session_id, class_arm_id, subject_id)
);

-- A subject teacher can only be assigned a subject the class offers that session.
create or replace function app.subject_assignment_check() returns trigger
language plpgsql security definer set search_path = public, app as $$
begin
  if not exists (
      select 1 from class_subjects cs join class_arms a on a.class_id = cs.class_id
      where a.id = new.class_arm_id and cs.session_id = new.session_id and cs.subject_id = new.subject_id) then
    raise exception 'This class does not offer that subject in the session' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger subject_assignment_check before insert or update on subject_teacher_assignments
  for each row execute function app.subject_assignment_check();

-- ---------------------------------------------------------------------------
-- Families, guardians and students
-- ---------------------------------------------------------------------------
create table families (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references schools(id) on delete restrict,
  name        text not null check (length(trim(name)) between 2 and 120),   -- e.g. "Eze family"
  address     text not null default '',
  notes       text not null default '',
  created_at  timestamptz not null default now(),
  unique (school_id, id)
);

create table guardians (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references schools(id) on delete restrict,
  family_id    uuid,
  user_id      uuid references users(id) on delete restrict,   -- parent-portal login, if given
  title        text not null default '',
  full_name    text not null check (length(trim(full_name)) >= 2),
  phone        text check (phone is null or phone ~ '^\+[0-9]{8,15}$'),
  email        citext,
  occupation   text not null default '',
  address      text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  foreign key (school_id, family_id) references families(school_id, id) on delete restrict,
  unique (school_id, user_id),
  unique (school_id, id),
  check (phone is not null or email is not null)
);

-- A guardian's login must be a parent member of the same school.
create or replace function app.guardian_check_user() returns trigger
language plpgsql security definer set search_path = public, app as $$
begin
  if new.user_id is not null and not exists (
      select 1 from memberships m where m.school_id = new.school_id and m.user_id = new.user_id and m.role = 'parent') then
    raise exception 'The linked login must be a parent account of this school' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger guardian_check_user before insert or update of user_id on guardians
  for each row execute function app.guardian_check_user();

create table students (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references schools(id) on delete restrict,
  admission_no     text not null check (length(trim(admission_no)) between 2 and 30),
  first_name       text not null check (length(trim(first_name)) >= 1),
  middle_name      text not null default '',
  last_name        text not null check (length(trim(last_name)) >= 1),
  gender           text not null check (gender in ('male','female')),
  date_of_birth    date not null check (date_of_birth > date '1980-01-01'),
  admitted_on      date not null,
  family_id        uuid,
  state_of_origin  text not null default '',
  lga              text not null default '',
  nationality      text not null default 'Nigerian',
  religion         text not null default '',
  blood_group      text check (blood_group in ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
  genotype         text check (genotype in ('AA','AS','AC','SS','SC','CC')),
  medical_notes    text not null default '',
  address          text not null default '',
  status           text not null default 'active'
                   check (status in ('active','transferred','withdrawn','graduated')),
  status_changed_on date,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (school_id, family_id) references families(school_id, id) on delete restrict,
  unique (school_id, admission_no),
  unique (school_id, id),
  check (admitted_on >= date_of_birth)
);
create index students_name_idx on students(school_id, last_name, first_name);

create table student_photos (
  student_id    uuid primary key,
  school_id     uuid not null,
  content_type  text not null check (content_type in ('image/jpeg','image/png','image/webp')),
  data          bytea not null check (octet_length(data) between 100 and 524288),
  updated_at    timestamptz not null default now(),
  foreign key (school_id, student_id) references students(school_id, id) on delete restrict
);

create table student_guardians (
  school_id         uuid not null,
  student_id        uuid not null,
  guardian_id       uuid not null,
  relationship      text not null check (relationship in ('father','mother','guardian','grandparent','uncle','aunt','sibling','other')),
  is_primary        boolean not null default false,
  can_pick_up       boolean not null default true,
  primary key (student_id, guardian_id),
  foreign key (school_id, student_id) references students(school_id, id) on delete restrict,
  foreign key (school_id, guardian_id) references guardians(school_id, id) on delete restrict
);
create index student_guardians_guardian_idx on student_guardians(guardian_id);
create unique index student_guardians_one_primary on student_guardians(student_id) where is_primary;

create table emergency_contacts (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null,
  student_id    uuid not null,
  full_name     text not null check (length(trim(full_name)) >= 2),
  relationship  text not null default '',
  phone         text not null check (phone ~ '^\+[0-9]{8,15}$'),
  priority      int not null default 1 check (priority between 1 and 5),
  created_at    timestamptz not null default now(),
  foreign key (school_id, student_id) references students(school_id, id) on delete restrict
);

create table previous_schools (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null,
  student_id      uuid not null,
  school_name     text not null check (length(trim(school_name)) >= 2),
  last_class      text not null default '',
  left_on         date,
  reason          text not null default '',
  created_at      timestamptz not null default now(),
  foreign key (school_id, student_id) references students(school_id, id) on delete restrict
);

-- ---------------------------------------------------------------------------
-- Enrolments (a student in a class arm for a session) and status history
-- ---------------------------------------------------------------------------
create table enrollments (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null,
  student_id    uuid not null,
  session_id    uuid not null,
  class_arm_id  uuid not null,
  starts_on     date not null,
  ends_on       date,
  status        text not null default 'active' check (status in ('active','moved','completed','left')),
  note          text not null default '',
  created_by    uuid references users(id),
  created_at    timestamptz not null default now(),
  foreign key (school_id, student_id) references students(school_id, id) on delete restrict,
  foreign key (school_id, session_id) references academic_sessions(school_id, id) on delete restrict,
  foreign key (school_id, class_arm_id) references class_arms(school_id, id) on delete restrict,
  unique (school_id, id),
  check ((status = 'active') = (ends_on is null)),
  check (ends_on is null or ends_on >= starts_on)
);
create unique index enrollments_one_active on enrollments(student_id) where status = 'active';
create index enrollments_arm_idx on enrollments(class_arm_id, session_id) where status = 'active';

-- Closed enrolments are history and cannot be changed by the application.
create or replace function app.enrollments_guard() returns trigger
language plpgsql as $$
begin
  if current_user = 'sms_app' and old.status <> 'active' then
    raise exception 'Past enrolments cannot be changed' using errcode = '42501';
  end if;
  if current_user = 'sms_app' and (new.student_id <> old.student_id or new.session_id <> old.session_id
     or new.class_arm_id <> old.class_arm_id or new.starts_on <> old.starts_on) then
    raise exception 'Close the enrolment and open a new one instead of editing it' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger enrollments_guard before update on enrollments for each row execute function app.enrollments_guard();

create table student_status_history (
  id                  bigserial primary key,
  school_id           uuid not null,
  student_id          uuid not null,
  from_status         text,
  to_status           text not null,
  effective_on        date not null,
  reason              text not null default '',
  destination_school  text not null default '',
  recorded_by         uuid references users(id),
  recorded_by_name    text not null default '',
  created_at          timestamptz not null default now(),
  foreign key (school_id, student_id) references students(school_id, id) on delete restrict
);
create index student_status_history_idx on student_status_history(student_id, created_at);

create or replace function app.history_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'History records cannot be changed or deleted' using errcode = '42501';
end $$;
create trigger student_status_history_immutable before update or delete on student_status_history
  for each row execute function app.history_immutable();
create trigger staff_employment_history_immutable before update or delete on staff_employment_history
  for each row execute function app.history_immutable();

-- A student's status only changes through app.change_student_status, which
-- closes the enrolment and writes the history row in the same transaction.
create or replace function app.students_guard() returns trigger
language plpgsql as $$
begin
  if current_user = 'sms_app' and new.status is distinct from old.status
     and coalesce(current_setting('app.status_change', true), '') <> 'on' then
    raise exception 'Use the transfer, withdraw, graduate or re-admit actions to change a student''s status'
      using errcode = '42501';
  end if;
  return new;
end $$;
create trigger students_guard before update on students for each row execute function app.students_guard();

create or replace function app.change_student_status(p_student uuid, p_to text, p_on date, p_reason text, p_destination text)
returns void language plpgsql security invoker set search_path = public, app as $$
declare s students; v_name text;
begin
  if not app.is_school_admin() then
    raise exception 'Only a school administrator can change a student''s status' using errcode = '42501';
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

-- Next admission or staff number, e.g. GMS/2026/0143 or GMS/STF/0012.
create or replace function app.next_number(p_kind text, p_year int) returns text
language plpgsql security definer set search_path = public, app as $$
declare v_school uuid := app.current_school_id(); v_code text; v_n int;
begin
  if v_school is null or not app.is_school_admin() then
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
-- Who may see a student, guardian or family
--   administrators and bursars: every student of the school
--   teachers: students actively enrolled in an arm they teach (class teacher
--             or subject teacher) in that enrolment's session
--   parents: their own children only
-- ---------------------------------------------------------------------------
create or replace function app.can_see_student(p_student uuid) returns boolean
language sql stable security definer set search_path = public, app as $$
  select app.has_any_school_role(array['school_admin','bursar'])
      or (app.has_school_role('teacher') and exists (
            select 1 from enrollments e
            where e.student_id = p_student and e.status = 'active'
              and e.school_id = app.current_school_id()
              and (exists (select 1 from class_teacher_assignments ct
                           where ct.class_arm_id = e.class_arm_id and ct.session_id = e.session_id
                             and ct.staff_id = app.current_staff_id())
                or exists (select 1 from subject_teacher_assignments sa
                           where sa.class_arm_id = e.class_arm_id and sa.session_id = e.session_id
                             and sa.staff_id = app.current_staff_id()))))
      or (app.has_school_role('parent') and exists (
            select 1 from student_guardians sg join guardians g on g.id = sg.guardian_id
            where sg.student_id = p_student and g.user_id = app.setting_uuid('app.user_id')
              and g.school_id = app.current_school_id()))
$$;

create or replace function app.can_see_guardian(p_guardian uuid) returns boolean
language sql stable security definer set search_path = public, app as $$
  select app.has_any_school_role(array['school_admin','bursar'])
      or exists (select 1 from guardians g where g.id = p_guardian and g.user_id = app.setting_uuid('app.user_id')
                   and g.school_id = app.current_school_id())
      or (app.has_school_role('teacher') and exists (
            select 1 from student_guardians sg where sg.guardian_id = p_guardian and app.can_see_student(sg.student_id)))
$$;

create or replace function app.can_see_family(p_family uuid) returns boolean
language sql stable security definer set search_path = public, app as $$
  select app.has_any_school_role(array['school_admin','bursar'])
      or exists (select 1 from students s where s.family_id = p_family and app.can_see_student(s.id))
$$;

-- ---------------------------------------------------------------------------
-- Housekeeping triggers
-- ---------------------------------------------------------------------------
create trigger academic_sessions_touch before update on academic_sessions for each row execute function app.touch_updated_at();
create trigger terms_touch before update on terms for each row execute function app.touch_updated_at();
create trigger classes_touch before update on classes for each row execute function app.touch_updated_at();
create trigger staff_touch before update on staff for each row execute function app.touch_updated_at();
create trigger guardians_touch before update on guardians for each row execute function app.touch_updated_at();
create trigger students_touch before update on students for each row execute function app.touch_updated_at();

-- Refuse new records when the school's plan lacks the academics feature.
do $$
declare t text;
begin
  foreach t in array array['academic_sessions','terms','classes','class_arms','subjects','class_subjects',
                           'departments','positions','staff','class_teacher_assignments','subject_teacher_assignments',
                           'families','guardians','students','student_photos','student_guardians','emergency_contacts',
                           'previous_schools','enrollments'] loop
    execute format('create trigger %I before insert on %I for each row execute function app.enforce_feature(''academics'')',
                   t || '_feature', t);
  end loop;
end $$;

-- ============================================================================
-- Row-Level Security
-- ============================================================================
do $$
declare t text;
begin
  -- School structure: every member of the school may read it; only
  -- administrators may change it.
  foreach t in array array['academic_sessions','terms','classes','class_arms','subjects','class_subjects',
                           'class_teacher_assignments','subject_teacher_assignments'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (school_id = (select app.current_school_id()))', t || '_select', t);
    execute format('create policy %I on %I for insert with check (school_id = (select app.current_school_id()) and app.is_school_admin())', t || '_insert', t);
    execute format('create policy %I on %I for update using (school_id = (select app.current_school_id()) and app.is_school_admin()) with check (school_id = (select app.current_school_id()) and app.is_school_admin())', t || '_update', t);
    execute format('create policy %I on %I for delete using (school_id = (select app.current_school_id()) and app.is_school_admin())', t || '_delete', t);
  end loop;

  -- Departments and positions: staff may read, administrators change.
  foreach t in array array['departments','positions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (school_id = (select app.current_school_id()) and app.has_any_school_role(array[''school_admin'',''bursar'',''teacher'']))', t || '_select', t);
    execute format('create policy %I on %I for insert with check (school_id = (select app.current_school_id()) and app.is_school_admin())', t || '_insert', t);
    execute format('create policy %I on %I for update using (school_id = (select app.current_school_id()) and app.is_school_admin()) with check (school_id = (select app.current_school_id()) and app.is_school_admin())', t || '_update', t);
    execute format('create policy %I on %I for delete using (school_id = (select app.current_school_id()) and app.is_school_admin())', t || '_delete', t);
  end loop;

  -- Student-owned records: visible to whoever may see the student; changed
  -- by administrators only.
  foreach t in array array['student_photos','student_guardians','emergency_contacts','previous_schools',
                           'enrollments','student_status_history'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (school_id = (select app.current_school_id()) and app.can_see_student(student_id))', t || '_select', t);
    execute format('create policy %I on %I for insert with check (school_id = (select app.current_school_id()) and app.is_school_admin())', t || '_insert', t);
    execute format('create policy %I on %I for update using (school_id = (select app.current_school_id()) and app.is_school_admin()) with check (school_id = (select app.current_school_id()) and app.is_school_admin())', t || '_update', t);
    execute format('create policy %I on %I for delete using (school_id = (select app.current_school_id()) and app.is_school_admin())', t || '_delete', t);
  end loop;
end $$;

alter table number_sequences enable row level security;   -- reached only through app.next_number()

alter table students enable row level security;
create policy students_select on students for select
  using (school_id = (select app.current_school_id()) and app.can_see_student(id));
create policy students_insert on students for insert
  with check (school_id = (select app.current_school_id()) and app.is_school_admin());
create policy students_update on students for update
  using (school_id = (select app.current_school_id()) and app.is_school_admin())
  with check (school_id = (select app.current_school_id()) and app.is_school_admin());

alter table guardians enable row level security;
create policy guardians_select on guardians for select
  using (school_id = (select app.current_school_id()) and app.can_see_guardian(id));
create policy guardians_insert on guardians for insert
  with check (school_id = (select app.current_school_id()) and app.is_school_admin());
create policy guardians_update on guardians for update
  using (school_id = (select app.current_school_id()) and app.is_school_admin())
  with check (school_id = (select app.current_school_id()) and app.is_school_admin());

alter table families enable row level security;
create policy families_select on families for select
  using (school_id = (select app.current_school_id()) and app.can_see_family(id));
create policy families_insert on families for insert
  with check (school_id = (select app.current_school_id()) and app.is_school_admin());
create policy families_update on families for update
  using (school_id = (select app.current_school_id()) and app.is_school_admin())
  with check (school_id = (select app.current_school_id()) and app.is_school_admin());

-- Staff records: administrators see everyone; a staff member sees their own.
alter table staff enable row level security;
create policy staff_select on staff for select
  using (school_id = (select app.current_school_id())
         and (app.is_school_admin() or user_id = app.setting_uuid('app.user_id')));
create policy staff_insert on staff for insert
  with check (school_id = (select app.current_school_id()) and app.is_school_admin());
create policy staff_update on staff for update
  using (school_id = (select app.current_school_id()) and app.is_school_admin())
  with check (school_id = (select app.current_school_id()) and app.is_school_admin());

alter table staff_employment_history enable row level security;
create policy staff_history_select on staff_employment_history for select
  using (school_id = (select app.current_school_id()) and app.is_school_admin());
create policy staff_history_insert on staff_employment_history for insert
  with check (school_id = (select app.current_school_id()) and app.is_school_admin());

-- Names of the teachers assigned to classes, for anyone in the school
-- (staff records themselves stay private to administrators).
create or replace function app.staff_directory()
returns table (staff_id uuid, display_name text, user_id uuid)
language sql stable security definer set search_path = public, app as $$
  select st.id, trim(both ' ' from concat_ws(' ', nullif(st.title, ''), st.first_name, st.last_name)), st.user_id
  from staff st
  where st.school_id = app.current_school_id() and st.status <> 'exited'
    and app.has_any_school_role(array['school_admin','bursar','teacher'])
  order by st.last_name, st.first_name
$$;

-- ============================================================================
-- Privileges for the application role. No DELETE on students, enrolments,
-- families, guardians, staff or any history table.
-- ============================================================================
grant select, insert, update, delete on academic_sessions, terms, classes, class_arms, subjects, class_subjects,
  class_teacher_assignments, subject_teacher_assignments, departments, positions,
  student_photos, student_guardians, emergency_contacts, previous_schools to sms_app;
revoke delete on academic_sessions, terms from sms_app;
grant select, insert, update on students, families, guardians, staff, enrollments to sms_app;
grant select, insert on student_status_history, staff_employment_history to sms_app;
grant usage on sequence student_status_history_id_seq, staff_employment_history_id_seq to sms_app;

grant execute on all functions in schema app to sms_app;
