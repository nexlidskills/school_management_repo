# Termly: school management for Nigerian schools

Termly is a multi-school (SaaS) school management system for nursery, primary and secondary schools.
Each school has its own private records, users, classes, fees and reports, and **no school can see
another school's data**. PostgreSQL enforces this, not only the screens.

> **Status: Phases 0 to 3 are complete.** Phase 0 is the foundation: sign-in, roles, school isolation,
> plans and feature switches, the activity log and the platform admin area. Phase 1 adds sessions and
> terms, classes and arms, subjects, teacher assignments, staff records, students, families, guardians
> and admissions. Phase 2 adds attendance: daily class registers, staff attendance, holidays, summaries
> and a low-attendance flag. Phase 3 adds results: assessment schemes and grading scales, score entry,
> the approval workflow (subject teacher, class teacher, principal, published) and report cards with PDF
> download. Fees and the rest arrive in the phases listed under
> [Roadmap](#roadmap).

## Demo accounts

After `npm run db:reset`, every demo account uses the password **`Termly2026!`**. All people and
schools are fictional.

| Who | Sign in with | What they show |
|---|---|---|
| Platform administrator | `platform@termly.example` | All schools, plans, feature switches, suspending a school |
| Principal, Greenfield (Premium plan) | `principal@greenfield.example` | Full school administration |
| Bursar, Greenfield | `bursar@greenfield.example` | Finance-only menu |
| Teachers, Greenfield | `ngozi.okafor@greenfield.example`, `tunde.bakare@greenfield.example` | Teacher menu; each sees only the students of the arms they teach |
| Parent, Greenfield | `0803 555 0111` (phone) or `eze.family@example.com` | Signing in with a phone number |
| Parent at **two** schools | `adeyemi.family@example.com` | One login, chooses a school, sees each one separately |
| Principal, Crestview (Starter plan plus Fees add-on) | `head@crestview.example` | Fewer features on a smaller plan |
| Head teacher, St. Bridget's (suspended) | `head@stbridgets.example` | Sign-in refused while the school is suspended |

Greenfield's demo data has sessions 2025/2026 (closed) and 2026/2027 (first term current), 14 classes
from Nursery 1 to SS 3, 26 subjects, 8 staff, 13 families and 34 students (one withdrawn, one
graduated). Crestview has 3 students, one of them the second child of the shared Adeyemi parent.

Greenfield also has a full first term of attendance (64 school days, with Independence Day and a mid-term
break as holidays) and staff attendance. Tobi Adewale (61%) and Ifeoma Nwachukwu (66%) are below the 75%
flag. On the last day, 18 Dec 2026, the registers of SS 2 A and Primary 4 A were not taken: Tunde Bakare,
Primary 4 A's class teacher, can take his.

Results: every Greenfield class has published third-term 2025/2026 report cards. In the current term the
classes are at different stages so the whole workflow can be tried: Nursery 1 A is open, Nursery 2 A and
Primary 4 A are published, Primary 5 A is approved (waiting to publish), SS 1 A is submitted to the
principal, JSS 1 A has every subject accepted except Mathematics (submitted, waiting for the class teacher),
and JSS 1 B has English half entered by Tunde Bakare with Mathematics not yet started. Nursery classes use a
skills report instead of scores, and SS classes use the WAEC A1 to F9 scale with three CAs and a 70-mark exam.

**School ids.** Every table's primary key is an auto-numbered `id`, and every school record carries
`school_id`, a foreign key to `schools.id`. The demo schools have fixed ids: **Greenfield = 1** (the
demo/test school), **Crestview = 2**, **St. Bridget's = 3**. A school created on the platform gets the
next number (4, 5, …). Page addresses use these ids too, for example `/students/38` or
`/platform/schools/2`. Knowing an id gives no access: the database still checks every request against
the signed-in user's school.

## Running it locally

Requirements: Node.js 22 and PostgreSQL 16.

```bash
npm install
```

```bash
cp .env.example .env.local    # then put your local passwords in it
```

1. Create an owner login and two databases (`termly`, `termly_test`) owned by it.
2. As a PostgreSQL admin, run `db/roles.sql` after replacing the password in it. This creates the
   limited `sms_app` login the web app uses.
3. Build the database and load the demo data:

```bash
npm run db:reset
```

```bash
npm run dev
```

Other commands:

| Command | What it does |
|---|---|
| `npm test` | Rebuilds the test database and runs the isolation and security tests |
| `npm run db:migrate` | Applies new migrations only, which is safe on a live database |
| `npm run db:reset` | **Development only.** Wipes the database and reloads the demo data |
| `npm run typecheck` / `npm run lint` / `npm run build` | Code checks and production build |

## How school data is kept separate

1. **Two database logins.** Migrations run as the owner. The web app connects as `sms_app`, which owns
   nothing. Row-Level Security therefore always applies to it, and it cannot change table structure or
   reach sessions and login history directly.
2. **Every request is bound to a user and a school.** `withContext()` in `src/lib/db/index.ts` opens a
   transaction and sets `app.user_id` and `app.school_id`.
3. **The database checks that claim.** `app.current_school_id()` returns the school only if the user has
   an active membership in it and the school is not suspended. Every policy compares each row's
   `school_id` with that value, so a wrong or forged school id matches nothing.
4. **Guards.**
   - Only the platform can change a school's name, plan, status or subscription, switch features or
     create platform admins.
   - A school can only reset passwords for people who belong to that school alone.
   - The activity log cannot be edited, deleted or truncated.
5. **Feature switches.** `app.school_has_feature()` combines the plan with per-school overrides. Menus
   hide modules a school lacks, and `app.enforce_feature()` triggers make the database refuse new rows in
   a module the school's plan lacks.
6. **Records can only point inside their own school.** Every reference between school records is a
   composite foreign key `(school_id, id)`, so a Greenfield enrolment can never name a Crestview class.
7. **Who sees which student** (`app.can_see_student()`):
   - administrators and bursars see every student of their school;
   - teachers see only students actively enrolled in an arm they teach this session, as class teacher
     or subject teacher;
   - parents see only their own children.
   Guardians, families, photos, contacts, enrolments and status history follow the same rule. Staff
   records are visible only to administrators, and each staff member sees their own.
8. **History is kept.** Students, enrolments, families, guardians and staff cannot be deleted by the app.
   A student's status changes only through `app.change_student_status()`, which closes the enrolment and
   writes an unchangeable history row. Staff changes are written to employment history by a trigger.
   Past enrolments cannot be edited.
9. **Readable ids, same protection.** Ids are plain numbers, so they can be guessed; that is fine because
   access never depends on an id being secret. A Crestview user asking for Greenfield's student 38 gets
   "not found", exactly as for a student that does not exist. New sign-in accounts are created through
   `app.create_user()`, which only administrators may call and which never creates a platform admin.
10. **Attendance** (`db/migrations/0003_attendance.sql`):
    - registers can only be taken on a school day of the current term: not in the future, not at
      weekends, not on a holiday;
    - closing a term locks its attendance;
    - only the class teacher or an administrator can take or correct a register, and subject teachers
      can only view it;
    - a student can only be marked on the register of the class they were in that day;
    - parents see only their own children's marks, and bursars see none;
    - registers and marks cannot be deleted, and every register taken or corrected goes in the activity log.
    The visibility rules are worked out once per query rather than once per row, so they stay fast as
    years of marks build up.
    Attendance % = (present + late) ÷ (days marked − excused). Each school sets its own flag (default 75%).
11. **Results** (`db/migrations/0004_results.sql`):
    - assessment components (CA and exam) and grading scales are set by each school, never hardcoded,
      and must add up to 100; when a term's results start, its scheme and scale are frozen for that term;
    - subject teachers enter scores only for the subjects and arms they teach, within each component's
      maximum, and only while the sheet is a draft or returned;
    - every status change (submit, accept, return, approve, publish, reopen) is made by a database
      function that checks the person's role; the app cannot write a status or a computed total directly;
    - publishing stores each report card as a numbered version that can never be changed or deleted;
      reopening results withdraws the cards and needs a reason, and republishing adds a new version;
    - parents see only their own children's published, non-withdrawn cards; bursars see no results;
    - every score change and workflow step is in the activity log and the class history.
12. **Sign-in.**
   - Passwords use Argon2id.
   - The session is a random token in an httpOnly cookie, and only its SHA-256 hash is stored.
   - Five wrong passwords lock an account for 15 minutes.
   - Accounts created by an admin start with a temporary password that must be changed.
   - Resetting a password or removing access signs that person out everywhere.

`tests/tenant-isolation.test.ts`, `tests/academics.test.ts`, `tests/attendance.test.ts` and `tests/results.test.ts` (80 tests) prove these rules against a real database:
cross-school reads and writes, forged contexts, suspended schools, plan changes, feature switches,
activity-log tampering, session hijacking, lockout, teacher and parent scoping, exactly three terms per
session, one current term, admission numbering, protected history, one active enrolment per student, and
the attendance and results rules above.

## Deploying (outline)

The plan is **Supabase** for PostgreSQL and **Vercel** for the app.

1. Create a Supabase project. In its SQL editor, run `db/roles.sql` with a strong password.
2. Set `DATABASE_OWNER_URL` to the project's `postgres` connection string and run `npm run db:migrate`.
   Never run `db:reset` against production.
3. In Vercel, import the repository and set `DATABASE_URL` to the **`sms_app`** connection string
   (Supabase's pooled connection). The app must never get the owner connection.
4. Create your own platform administrator. The demo seed is for development only.

## Project layout

```
db/roles.sql                 one-time database login setup
db/migrations/*.sql          tables, Row-Level Security, triggers and functions (source of truth)
scripts/                     migrate, seed (demo data), reset (development only)
src/lib/db/                  connection, per-request context, Drizzle table definitions
src/lib/auth/                passwords and sessions
src/lib/permissions.ts       roles and permissions
src/lib/features.ts          modules and the feature each needs
src/app/(school)/            the school app: dashboard, students, classes and subjects, staff,
                             users and roles, settings, activity log
src/app/actions/             server actions (every one checks permission, feature and audits)
src/app/platform/            platform administration
tests/                       database security tests
```

## Roadmap

| Phase | Scope |
|---|---|
| **0 (done)** | Foundation: schools, plans, feature switches, users and roles, sign-in, isolation, activity log, platform admin |
| **1 (done)** | Sessions and terms, classes and arms, subjects, teacher assignments, staff records, students, guardians and families, admissions, transfers and withdrawals |
| **2 (done)** | Attendance: class registers, staff attendance, holidays, summaries, low-attendance flag |
| **3 (done)** | Assessment setup, score entry, result approval, report cards (PDF), nursery skills reports |
| 4 | Fees, invoices, payments, receipts, reversals, statements |
| 5 | Parent portal and announcements |
| 6 | Staff payroll and expenses |
| 7 | Promotion and moving to a new session |
| 8 | Reports and dashboards |
| 9 | Security review and launch preparation |
