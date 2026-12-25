-- Phase 10b: importing old student lists (Excel, CSV or photos read by the AI).
--
-- Old class lists often have no date of birth. A student's date of birth is
-- now optional, so an imported student can be saved without a made-up date
-- and the school can add the real one later. Admission through the form still
-- asks for it.
alter table students alter column date_of_birth drop not null;
comment on column students.date_of_birth is 'Optional: imported students may not have one yet.';
