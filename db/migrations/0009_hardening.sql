-- ============================================================================
-- 0009: hardening before launch
--   1. indexes for the foreign keys and filters the app uses most
--   2. throttling of sign-in attempts by IP address and by identifier
--   3. functions in the app schema are executable only by sms_app (not PUBLIC)
--   4. on Supabase: the anon and authenticated roles get no access at all
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Indexes. Every foreign key the app joins or filters on gets an index on
-- the referenced id (where no index already starts with that column). Columns
-- that only record who did something (created_by, recorded_by, ...) are left out.
-- ---------------------------------------------------------------------------
create index if not exists announcement_targets_class_arm_id_idx on announcement_targets (class_arm_id);
create index if not exists announcement_targets_student_id_idx on announcement_targets (student_id);
create index if not exists attendance_registers_term_id_idx on attendance_registers (term_id);
create index if not exists class_result_batches_class_arm_id_idx on class_result_batches (class_arm_id);
create index if not exists class_result_batches_config_id_idx on class_result_batches (config_id);
create index if not exists class_subjects_class_id_idx on class_subjects (class_id);
create index if not exists class_subjects_subject_id_idx on class_subjects (subject_id);
create index if not exists class_teacher_assignments_class_arm_id_idx on class_teacher_assignments (class_arm_id);
create index if not exists class_teacher_assignments_staff_id_idx on class_teacher_assignments (staff_id);
create index if not exists classes_next_class_id_idx on classes (next_class_id);
create index if not exists emergency_contacts_student_id_idx on emergency_contacts (student_id);
create index if not exists enrollments_session_id_idx on enrollments (session_id);
create index if not exists expenses_category_id_idx on expenses (category_id);
create index if not exists fee_adjustments_fee_item_id_idx on fee_adjustments (fee_item_id);
create index if not exists fee_adjustments_term_id_idx on fee_adjustments (term_id);
create index if not exists fee_schedules_class_id_idx on fee_schedules (class_id);
create index if not exists fee_schedules_fee_item_id_idx on fee_schedules (fee_item_id);
create index if not exists fee_subscriptions_fee_item_id_idx on fee_subscriptions (fee_item_id);
create index if not exists guardians_family_id_idx on guardians (family_id);
create index if not exists guardians_user_id_idx on guardians (user_id);
create index if not exists invoice_lines_adjustment_id_idx on invoice_lines (adjustment_id);
create index if not exists invoice_lines_fee_item_id_idx on invoice_lines (fee_item_id);
create index if not exists level_result_settings_grading_scale_id_idx on level_result_settings (grading_scale_id);
create index if not exists level_result_settings_scheme_id_idx on level_result_settings (scheme_id);
create index if not exists login_events_user_id_idx on login_events (user_id);
create index if not exists payslip_lines_component_id_idx on payslip_lines (component_id);
create index if not exists previous_schools_student_id_idx on previous_schools (student_id);
create index if not exists promotion_decisions_enrollment_id_idx on promotion_decisions (enrollment_id);
create index if not exists promotion_decisions_from_class_arm_id_idx on promotion_decisions (from_class_arm_id);
create index if not exists promotion_decisions_rollover_id_idx on promotion_decisions (rollover_id);
create index if not exists promotion_decisions_student_id_idx on promotion_decisions (student_id);
create index if not exists promotion_decisions_to_class_arm_id_idx on promotion_decisions (to_class_arm_id);
create index if not exists promotion_rule_subjects_subject_id_idx on promotion_rule_subjects (subject_id);
create index if not exists report_cards_term_id_idx on report_cards (term_id);
create index if not exists result_events_sheet_id_idx on result_events (sheet_id);
create index if not exists salary_payments_run_id_idx on salary_payments (run_id);
create index if not exists salary_payments_staff_id_idx on salary_payments (staff_id);
create index if not exists salary_structure_lines_component_id_idx on salary_structure_lines (component_id);
create index if not exists schools_plan_id_idx on schools (plan_id);
create index if not exists score_sheets_class_arm_id_idx on score_sheets (class_arm_id);
create index if not exists score_sheets_subject_id_idx on score_sheets (subject_id);
create index if not exists scores_component_id_idx on scores (component_id);
create index if not exists sessions_membership_id_idx on sessions (membership_id);
create index if not exists skill_ratings_item_id_idx on skill_ratings (item_id);
create index if not exists skill_ratings_student_id_idx on skill_ratings (student_id);
create index if not exists staff_department_id_idx on staff (department_id);
create index if not exists staff_position_id_idx on staff (position_id);
create index if not exists staff_user_id_idx on staff (user_id);
create index if not exists staff_attendance_term_id_idx on staff_attendance (term_id);
create index if not exists staff_pay_structure_id_idx on staff_pay (structure_id);
create index if not exists staff_pay_lines_component_id_idx on staff_pay_lines (component_id);
create index if not exists student_term_reports_student_id_idx on student_term_reports (student_id);
create index if not exists students_family_id_idx on students (family_id);
create index if not exists subject_teacher_assignments_class_arm_id_idx on subject_teacher_assignments (class_arm_id);
create index if not exists subject_teacher_assignments_staff_id_idx on subject_teacher_assignments (staff_id);
create index if not exists subject_teacher_assignments_subject_id_idx on subject_teacher_assignments (subject_id);
create index if not exists trait_ratings_student_id_idx on trait_ratings (student_id);
create index if not exists trait_ratings_trait_id_idx on trait_ratings (trait_id);
create index if not exists login_events_ip_idx on login_events (ip, created_at desc) where not success;
create index if not exists login_events_identifier_idx on login_events (identifier, created_at desc) where not success;
create index if not exists sessions_expires_idx on sessions (expires_at);

-- ---------------------------------------------------------------------------
-- 2. Sign-in throttling. The per-account lock (5 wrong passwords, 15 minutes)
-- stays. On top of it: too many failures from one IP address (password
-- spraying across many accounts) or for one email/phone (including ones that
-- do not exist) in 15 minutes pause sign-in from there.
-- ---------------------------------------------------------------------------
create or replace function app.auth_throttled(p_identifier text, p_ip text)
returns text language sql stable security definer set search_path = public, app as $$
  select case
    when p_ip is not null and (select count(*) from login_events
          where ip = p_ip and not success and created_at > now() - interval '15 minutes') >= 30 then 'ip'
    when (select count(*) from login_events
          where identifier = left(p_identifier, 200) and not success and created_at > now() - interval '15 minutes') >= 10 then 'identifier'
  end
$$;

-- Old sign-in history is kept 12 months. Run by the owner (for example from a scheduled job).
create or replace function app.prune_login_events() returns bigint
language sql security definer set search_path = public, app as $$
  with d as (delete from login_events where created_at < now() - interval '12 months' returning 1) select count(*) from d
$$;
revoke execute on function app.prune_login_events() from public;

-- The latest migration applied, for the health check (the app cannot read schema_migrations itself).
create or replace function app.schema_version() returns text
language sql stable security definer set search_path = public, app as $$
  select name from schema_migrations order by name desc limit 1
$$;

-- ---------------------------------------------------------------------------
-- 3. Function privileges. PostgreSQL lets PUBLIC execute new functions by
-- default. Give that right to sms_app explicitly and take it from PUBLIC, so
-- no other database role (for example Supabase's API roles) can call them.
-- Functions earlier migrations deliberately kept from sms_app stay that way.
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and has_function_privilege('public', p.oid, 'execute')
  loop
    execute format('grant execute on function %s to sms_app', f.sig);
    execute format('revoke execute on function %s from public', f.sig);
  end loop;
end $$;
revoke execute on function app.prune_login_events() from sms_app;
alter default privileges in schema app revoke execute on functions from public;
alter default privileges in schema app grant execute on functions to sms_app;
revoke all on schema app from public;
grant usage on schema app to sms_app;

-- ---------------------------------------------------------------------------
-- 4. Supabase exposes the public schema through its Data API as the anon and
-- authenticated roles. Termly never uses that API: take every right away from
-- those roles, now and for tables created later. (No effect elsewhere.)
-- ---------------------------------------------------------------------------
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all sequences in schema public from %I', r);
      execute format('revoke all on all functions in schema public from %I', r);
      execute format('revoke all on all functions in schema app from %I', r);
      execute format('alter default privileges in schema public revoke all on tables from %I', r);
      execute format('alter default privileges in schema public revoke all on sequences from %I', r);
      execute format('alter default privileges in schema public revoke all on functions from %I', r);
    end if;
  end loop;
end $$;
