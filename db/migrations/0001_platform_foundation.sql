-- ============================================================================
-- Termly migration 0001: platform foundation
-- ----------------------------------------------------------------------------
-- Schools (tenants), plans and feature switches, users, school memberships
-- (roles), sessions, login history and the activity (audit) log.
--
-- HOW SCHOOL ISOLATION WORKS
--   Every request from the web app runs inside a transaction that first sets
--   two values:  app.user_id  and  app.school_id.
--   app.current_school_id() only returns that school if the user really has an
--   active membership in it and the school is not suspended. Row-Level Security
--   policies on every school table compare the row's school_id with it, so the
--   database itself refuses to show or change another school's rows.
--
-- The app connects as "sms_app", which owns nothing, so RLS always applies to
-- it. Migrations and seeds run as the owner role.
-- ============================================================================

create extension if not exists citext;
create schema if not exists app;

-- ---------------------------------------------------------------------------
-- Reference data: plans and features
-- ---------------------------------------------------------------------------
create table plans (
  key           text primary key check (key ~ '^[a-z_]+$'),
  name          text not null,
  description   text not null default '',
  price_kobo_per_term bigint not null default 0 check (price_kobo_per_term >= 0),
  sort_order    int not null default 0
);

create table features (
  key           text primary key check (key ~ '^[a-z_]+$'),
  name          text not null,
  description   text not null default '',
  sort_order    int not null default 0
);

create table plan_features (
  plan_key      text not null references plans(key) on delete cascade,
  feature_key   text not null references features(key) on delete cascade,
  primary key (plan_key, feature_key)
);

-- ---------------------------------------------------------------------------
-- Schools (tenants)
-- ---------------------------------------------------------------------------
create table schools (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(trim(name)) >= 3),
  short_code    text not null unique check (short_code ~ '^[A-Z0-9]{2,8}$'),
  levels        text[] not null default '{}'
                check (levels <@ array['nursery','primary','junior_secondary','senior_secondary']::text[]),
  address       text not null default '',
  city          text not null default '',
  state         text not null default '',
  phone         text not null default '',
  email         citext,
  motto         text not null default '',
  status        text not null default 'trial' check (status in ('trial','active','suspended')),
  plan_key      text not null references plans(key),
  subscription_ends_on date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table school_feature_overrides (
  school_id     uuid not null references schools(id) on delete cascade,
  feature_key   text not null references features(key) on delete cascade,
  enabled       boolean not null,
  reason        text not null default '',
  updated_by    uuid,
  updated_at    timestamptz not null default now(),
  primary key (school_id, feature_key)
);

-- ---------------------------------------------------------------------------
-- Users (global identities) and memberships (a user's role in a school)
-- ---------------------------------------------------------------------------
create table users (
  id                   uuid primary key default gen_random_uuid(),
  full_name            text not null check (length(trim(full_name)) >= 2),
  email                citext unique,
  phone                text unique check (phone ~ '^\+[0-9]{8,15}$'),
  password_hash        text not null,
  is_platform_admin    boolean not null default false,
  must_change_password boolean not null default true,
  status               text not null default 'active' check (status in ('active','disabled')),
  failed_logins        int not null default 0,
  locked_until         timestamptz,
  last_login_at        timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (email is not null or phone is not null)
);

create table memberships (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references schools(id) on delete restrict,
  user_id     uuid not null references users(id) on delete restrict,
  role        text not null check (role in ('school_admin','bursar','teacher','parent')),
  title       text not null default '',          -- e.g. "Principal", "Head teacher", "Vice principal"
  status      text not null default 'active' check (status in ('active','disabled')),
  created_by  uuid references users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (school_id, user_id, role),
  unique (school_id, id)                         -- target for composite foreign keys in later tables
);
create index memberships_user_idx on memberships(user_id);

-- ---------------------------------------------------------------------------
-- Sessions and login history (only reachable through functions below)
-- ---------------------------------------------------------------------------
create table sessions (
  id             uuid primary key default gen_random_uuid(),
  token_hash     bytea not null unique,
  user_id        uuid not null references users(id) on delete cascade,
  membership_id  uuid references memberships(id) on delete set null,
  created_at     timestamptz not null default now(),
  last_seen_at   timestamptz not null default now(),
  expires_at     timestamptz not null,
  ip             text,
  user_agent     text
);
create index sessions_user_idx on sessions(user_id);

create table login_events (
  id          bigserial primary key,
  user_id     uuid references users(id) on delete set null,
  identifier  text not null,
  success     boolean not null,
  reason      text not null default '',
  ip          text,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Activity (audit) log: append only
-- ---------------------------------------------------------------------------
create table audit_logs (
  id             bigserial primary key,
  school_id      uuid references schools(id) on delete restrict,   -- null = platform-level event
  actor_user_id  uuid references users(id),
  actor_name     text not null default '',
  actor_role     text not null default '',
  action         text not null,
  entity_type    text not null,
  entity_id      text,
  summary        text not null default '',
  changes        jsonb,
  ip             text,
  created_at     timestamptz not null default now()
);
create index audit_logs_school_idx on audit_logs(school_id, created_at desc);

-- ============================================================================
-- Context functions
-- ============================================================================
create or replace function app.setting_uuid(p_name text) returns uuid
language sql stable as $$
  select nullif(current_setting(p_name, true), '')::uuid
$$;

-- The signed-in user, only if active.
create or replace function app.current_user_id() returns uuid
language sql stable security definer set search_path = public, app as $$
  select u.id from users u
  where u.id = app.setting_uuid('app.user_id') and u.status = 'active'
$$;

create or replace function app.is_platform_admin() returns boolean
language sql stable security definer set search_path = public, app as $$
  select coalesce((select u.is_platform_admin from users u
                   where u.id = app.setting_uuid('app.user_id') and u.status = 'active'), false)
$$;

-- The school this request acts for: only returned when the user has an active
-- membership in it and the school is not suspended. Otherwise NULL, which
-- makes every school-scoped policy match nothing.
create or replace function app.current_school_id() returns uuid
language sql stable security definer set search_path = public, app as $$
  select s.id
  from schools s
  join memberships m on m.school_id = s.id
  join users u on u.id = m.user_id
  where s.id = app.setting_uuid('app.school_id')
    and m.user_id = app.setting_uuid('app.user_id')
    and m.status = 'active' and u.status = 'active' and s.status <> 'suspended'
  limit 1
$$;

create or replace function app.has_school_role(p_role text) returns boolean
language sql stable security definer set search_path = public, app as $$
  select exists (
    select 1 from memberships m
    where m.school_id = app.current_school_id()
      and m.user_id = app.setting_uuid('app.user_id')
      and m.role = p_role and m.status = 'active')
$$;

create or replace function app.user_in_current_school(p_user uuid) returns boolean
language sql stable security definer set search_path = public, app as $$
  select exists (select 1 from memberships m
                 where m.user_id = p_user and m.school_id = app.current_school_id())
$$;

-- True when the user belongs to the current school and to no other school.
-- A school may only manage accounts it fully owns, so one school can never
-- reset the password of a parent who also has children in another school.
create or replace function app.user_only_in_current_school(p_user uuid) returns boolean
language sql stable security definer set search_path = public, app as $$
  select app.user_in_current_school(p_user)
     and not exists (select 1 from memberships m
                     where m.user_id = p_user and m.school_id <> app.current_school_id())
     and not exists (select 1 from users u where u.id = p_user and u.is_platform_admin)
$$;

-- ============================================================================
-- Feature switches
-- ============================================================================
create or replace function app.school_has_feature(p_school uuid, p_feature text) returns boolean
language sql stable security definer set search_path = public, app as $$
  select coalesce(
    (select o.enabled from school_feature_overrides o
      where o.school_id = p_school and o.feature_key = p_feature),
    exists (select 1 from schools s join plan_features pf on pf.plan_key = s.plan_key
            where s.id = p_school and pf.feature_key = p_feature))
$$;

create or replace function app.school_features(p_school uuid) returns setof text
language sql stable security definer set search_path = public, app as $$
  select f.key from features f where app.school_has_feature(p_school, f.key) order by f.sort_order
$$;

-- Raise unless the current school has the feature. Used by module triggers.
create or replace function app.require_feature(p_school uuid, p_feature text) returns void
language plpgsql stable security definer set search_path = public, app as $$
begin
  if not app.school_has_feature(p_school, p_feature) then
    raise exception 'FEATURE_DISABLED: this school''s plan does not include "%"', p_feature
      using errcode = 'P0403';
  end if;
end $$;

-- Generic trigger: CREATE TRIGGER ... EXECUTE FUNCTION app.enforce_feature('finance')
create or replace function app.enforce_feature() returns trigger
language plpgsql as $$
begin
  perform app.require_feature(new.school_id, tg_argv[0]);
  return new;
end $$;

-- ============================================================================
-- Guard triggers (they only restrict the application role)
-- ============================================================================
create or replace function app.touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create trigger schools_touch before update on schools for each row execute function app.touch_updated_at();
create trigger users_touch before update on users for each row execute function app.touch_updated_at();
create trigger memberships_touch before update on memberships for each row execute function app.touch_updated_at();

-- A school can edit its contact details, but only the platform can change its
-- status, plan, code, name or subscription.
create or replace function app.schools_guard() returns trigger
language plpgsql as $$
begin
  if current_user = 'sms_app' and not app.is_platform_admin() then
    if new.status is distinct from old.status
       or new.plan_key is distinct from old.plan_key
       or new.short_code is distinct from old.short_code
       or new.name is distinct from old.name
       or new.subscription_ends_on is distinct from old.subscription_ends_on then
      raise exception 'Only the platform administrator can change a school''s name, code, status, plan or subscription'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger schools_guard before update on schools for each row execute function app.schools_guard();

create or replace function app.users_guard() returns trigger
language plpgsql as $$
begin
  if current_user = 'sms_app' and not app.is_platform_admin() then
    if tg_op = 'INSERT' and new.is_platform_admin then
      raise exception 'Only the platform can create platform administrators' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and new.is_platform_admin is distinct from old.is_platform_admin then
      raise exception 'Only the platform can change platform administrator rights' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and new.id = app.current_user_id()
       and new.status is distinct from old.status then
      raise exception 'You cannot change your own account status' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger users_guard before insert or update on users for each row execute function app.users_guard();

create or replace function app.audit_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'The activity log cannot be changed or deleted' using errcode = '42501';
end $$;
create trigger audit_logs_immutable before update or delete on audit_logs
  for each row execute function app.audit_immutable();
create trigger audit_logs_no_truncate before truncate on audit_logs
  for each statement execute function app.audit_immutable();

-- ============================================================================
-- Row-Level Security
-- ============================================================================
alter table plans enable row level security;
alter table features enable row level security;
alter table plan_features enable row level security;
alter table schools enable row level security;
alter table school_feature_overrides enable row level security;
alter table users enable row level security;
alter table memberships enable row level security;
alter table sessions enable row level security;
alter table login_events enable row level security;
alter table audit_logs enable row level security;

create policy plans_read on plans for select using (true);
create policy features_read on features for select using (true);
create policy plan_features_read on plan_features for select using (true);

create policy schools_select on schools for select
  using (app.is_platform_admin() or id = (select app.current_school_id()));
create policy schools_insert on schools for insert
  with check (app.is_platform_admin());
create policy schools_update on schools for update
  using (app.is_platform_admin() or (id = (select app.current_school_id()) and app.has_school_role('school_admin')))
  with check (app.is_platform_admin() or (id = (select app.current_school_id()) and app.has_school_role('school_admin')));

create policy overrides_select on school_feature_overrides for select
  using (app.is_platform_admin() or school_id = (select app.current_school_id()));
create policy overrides_insert on school_feature_overrides for insert with check (app.is_platform_admin());
create policy overrides_update on school_feature_overrides for update using (app.is_platform_admin()) with check (app.is_platform_admin());
create policy overrides_delete on school_feature_overrides for delete using (app.is_platform_admin());

create policy users_select on users for select
  using (app.is_platform_admin()
         or id = (select app.current_user_id())
         or app.user_in_current_school(id));
create policy users_insert on users for insert
  with check (app.is_platform_admin() or app.has_school_role('school_admin'));
create policy users_update on users for update
  using (app.is_platform_admin()
         or id = (select app.current_user_id())
         or (app.has_school_role('school_admin') and app.user_only_in_current_school(id)))
  with check (app.is_platform_admin()
         or id = (select app.current_user_id())
         or (app.has_school_role('school_admin') and app.user_only_in_current_school(id)));

create policy memberships_select on memberships for select
  using (app.is_platform_admin()
         or school_id = (select app.current_school_id()));
create policy memberships_insert on memberships for insert
  with check (app.is_platform_admin()
              or (school_id = (select app.current_school_id()) and app.has_school_role('school_admin')));
create policy memberships_update on memberships for update
  using (app.is_platform_admin()
         or (school_id = (select app.current_school_id()) and app.has_school_role('school_admin')))
  with check (app.is_platform_admin()
         or (school_id = (select app.current_school_id()) and app.has_school_role('school_admin')));

-- sessions and login_events: no policies, so the app role sees nothing directly.

create policy audit_select on audit_logs for select
  using (app.is_platform_admin() or school_id = (select app.current_school_id()));
create policy audit_insert on audit_logs for insert
  with check (actor_user_id = (select app.current_user_id())
              and (app.is_platform_admin() or school_id = (select app.current_school_id())));

-- ============================================================================
-- Authentication functions (narrow, security definer)
-- ============================================================================
create or replace function app.auth_find_user(p_identifier text)
returns table (id uuid, full_name text, password_hash text, status text, locked_until timestamptz,
               is_platform_admin boolean, must_change_password boolean)
language sql stable security definer set search_path = public, app as $$
  select u.id, u.full_name, u.password_hash, u.status, u.locked_until, u.is_platform_admin, u.must_change_password
  from users u
  where (u.email is not null and u.email = p_identifier::citext) or u.phone = p_identifier
  limit 1
$$;

create or replace function app.auth_register_attempt(p_user uuid, p_identifier text, p_success boolean,
                                                     p_reason text, p_ip text)
returns void language plpgsql security definer set search_path = public, app as $$
begin
  insert into login_events(user_id, identifier, success, reason, ip)
  values (p_user, left(p_identifier, 200), p_success, coalesce(p_reason, ''), p_ip);
  if p_user is null then return; end if;
  if p_success then
    update users set failed_logins = 0, locked_until = null, last_login_at = now() where id = p_user;
  else
    update users
       set failed_logins = failed_logins + 1,
           locked_until = case when failed_logins + 1 >= 5 then now() + interval '15 minutes' else locked_until end
     where id = p_user;
  end if;
end $$;

-- Active memberships of a user, for choosing which school to work in.
create or replace function app.auth_user_memberships(p_user uuid)
returns table (membership_id uuid, school_id uuid, school_name text, school_status text, role text, title text)
language sql stable security definer set search_path = public, app as $$
  select m.id, s.id, s.name, s.status, m.role, m.title
  from memberships m join schools s on s.id = m.school_id
  where m.user_id = p_user and m.status = 'active'
  order by s.name, m.role
$$;

create or replace function app.session_create(p_user uuid, p_token_hash bytea, p_membership uuid,
                                              p_ttl_hours int, p_ip text, p_user_agent text)
returns uuid language plpgsql security definer set search_path = public, app as $$
declare v_id uuid;
begin
  if p_membership is not null and not exists (
      select 1 from memberships m join schools s on s.id = m.school_id
      where m.id = p_membership and m.user_id = p_user and m.status = 'active' and s.status <> 'suspended') then
    raise exception 'Invalid membership for this user' using errcode = '42501';
  end if;
  delete from sessions where user_id = p_user and expires_at < now();
  insert into sessions(token_hash, user_id, membership_id, expires_at, ip, user_agent)
  values (p_token_hash, p_user, p_membership, now() + make_interval(hours => p_ttl_hours), p_ip, left(p_user_agent, 300))
  returning id into v_id;
  return v_id;
end $$;

create or replace function app.session_set_membership(p_token_hash bytea, p_membership uuid)
returns boolean language plpgsql security definer set search_path = public, app as $$
declare v_user uuid;
begin
  select user_id into v_user from sessions where token_hash = p_token_hash and expires_at > now();
  if v_user is null then return false; end if;
  if not exists (select 1 from memberships m join schools s on s.id = m.school_id
                 where m.id = p_membership and m.user_id = v_user and m.status = 'active' and s.status <> 'suspended') then
    return false;
  end if;
  update sessions set membership_id = p_membership where token_hash = p_token_hash;
  return true;
end $$;

-- Resolve a session token. Membership fields are NULL when the membership was
-- disabled or the school was suspended after sign-in.
create or replace function app.session_resolve(p_token_hash bytea)
returns table (session_id uuid, user_id uuid, full_name text, email text, phone text,
               is_platform_admin boolean, must_change_password boolean,
               membership_id uuid, school_id uuid, school_name text, school_status text, role text, title text)
language plpgsql security definer set search_path = public, app as $$
begin
  update sessions set last_seen_at = now()
   where token_hash = p_token_hash and expires_at > now() and last_seen_at < now() - interval '5 minutes';
  return query
  select se.id, u.id, u.full_name, u.email::text, u.phone, u.is_platform_admin, u.must_change_password,
         m.id, s.id, s.name, s.status, m.role, m.title
  from sessions se
  join users u on u.id = se.user_id and u.status = 'active'
  left join memberships m on m.id = se.membership_id and m.status = 'active'
  left join schools s on s.id = m.school_id and s.status <> 'suspended'
  where se.token_hash = p_token_hash and se.expires_at > now();
end $$;

create or replace function app.session_delete(p_token_hash bytea) returns void
language sql security definer set search_path = public, app as $$
  delete from sessions where token_hash = p_token_hash
$$;

-- Sign a user out everywhere except the given session (after a password change).
create or replace function app.session_delete_others(p_token_hash bytea) returns void
language sql security definer set search_path = public, app as $$
  delete from sessions s using sessions cur
  where cur.token_hash = p_token_hash and s.user_id = cur.user_id and s.token_hash <> p_token_hash
$$;

-- A school administrator adding a person who already has a Termly account
-- (for example a parent with children in two schools) links that account
-- instead of creating a duplicate. Only the id is revealed.
create or replace function app.find_user_for_linking(p_email text, p_phone text) returns uuid
language plpgsql stable security definer set search_path = public, app as $$
declare v uuid;
begin
  if not (app.is_platform_admin() or app.has_school_role('school_admin')) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select u.id into v from users u
   where (p_email is not null and u.email = p_email::citext) or (p_phone is not null and u.phone = p_phone)
   limit 1;
  return v;
end $$;

-- Signs a user out everywhere (after a password reset or when access is removed).
create or replace function app.session_revoke_user(p_user uuid) returns void
language plpgsql security definer set search_path = public, app as $$
begin
  if not (app.is_platform_admin()
          or (app.has_school_role('school_admin') and app.user_in_current_school(p_user))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  delete from sessions where user_id = p_user;
end $$;

-- ============================================================================
-- Privileges for the application role
-- ============================================================================
revoke all on all tables in schema public from public;
revoke all on all functions in schema app from public;
grant usage on schema public, app to sms_app;

grant select on plans, features, plan_features to sms_app;
grant select, insert, update on schools to sms_app;
grant select, insert, update, delete on school_feature_overrides to sms_app;
grant select, insert, update on users to sms_app;
grant select, insert, update on memberships to sms_app;
grant select, insert on audit_logs to sms_app;
grant usage on sequence audit_logs_id_seq to sms_app;
-- sessions, login_events: intentionally no direct grants.

grant execute on all functions in schema app to sms_app;
