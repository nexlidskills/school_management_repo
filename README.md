# Termly: school management for Nigerian schools

Termly is a multi-school (SaaS) school management system for nursery, primary and secondary schools.
Each school has its own private records, users, classes, fees and reports, and **no school can see
another school's data**. PostgreSQL enforces this, not only the screens.

> **Status: Phases 0 to 10 are complete.** Phase 0 is the foundation: sign-in, roles, school isolation,
> plans and feature switches, the activity log and the platform admin area. Phase 1 adds sessions and
> terms, classes and arms, subjects, teacher assignments, staff records, students, families, guardians
> and admissions. Phase 2 adds attendance: daily class registers, staff attendance, holidays, summaries
> and a low-attendance flag. Phase 3 adds results: assessment schemes and grading scales, score entry,
> the approval workflow (subject teacher, class teacher, principal, published) and report cards with PDF
> download. Phase 4 adds fees: fee items and per-term schedules, optional fees, discounts approved by an
> administrator, bills, payments with gap-free receipts, family payments and credit, two-person reversals,
> statements and PDF bills, receipts and statements. Phase 5 adds the parent portal (each child's attendance,
> report cards, fees and announcements) and announcements to everyone, all parents, all staff, chosen classes
> or chosen students, with read tracking and honest delivery records. Phase 6 adds payroll (pay items, salary
> structures, staff bank details, monthly payroll prepared by one person and approved by another, payslips with PDF,
> a bank transfer list) and expenses (categories, numbered expenses, receipts, voiding, income and expenditure).
> Phase 7 adds end-of-session promotion: rules per level, suggestions from the published results, the
> principal's decision for every student (promote, repeat or graduate), and the move to the new session in one
> step, with unpaid fees shown as arrears on new bills. Phase 8 adds **Reports**: 19 academic, financial and
> administrative reports with filters (session, term, class, date range, student), on screen or downloaded as CSV
> or PDF, and fuller dashboards for each role. Phase 9 prepares the launch: a security review, sign-in throttling,
> database indexes and paged lists, a health check, backups with a tested restore, a first-run setup for
> production, an in-app **Help** guide for every role and the [deployment guide](DEPLOY.md). Phase 10 adds the
> **AI assistant** add-on: teachers and the principal can draft report-card comments from each student's results
> and attendance, then check, edit and save them. Only first names and results are sent; see DEPLOY.md, step 4a.
> Schools can also **import old class lists** (Students → Import a list) from Excel or CSV, or from photos of the
> register with the AI assistant, check and correct every row, then save them all together.
> Each school can set its own **logo and colour** (School settings → Logo and colour, or from the platform); they
> show in the side menu and on report cards, bills, receipts, statements, payslips and report PDFs.
> Class teachers can **send their own class list for approval**; the principal, a school administrator or the bursar
> checks it and approves it, and only then are the students admitted. Bursars look after student records with the
> school administrators. Termly installs on phones like an app (Android: Install; iPhone: Add to Home Screen), and a
> register saved while the network is down is sent when it returns. Free phone notifications (absences, payments,
> report cards, announcements, approvals) once `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` are set (see DEPLOY.md 4b).

## Demo accounts

After `npm run db:reset`, every demo account uses the password **`Termly2026!`**. All people and
schools are fictional.

| Who | Sign in with | What they show |
|---|---|---|
| Platform administrator | `platform@termly.example` | All schools, plans, feature switches, suspending a school |
| Principal, Greenfield (Premium plan) | `principal@greenfield.example` | Full school administration |
| Bursar, Greenfield | `bursar@greenfield.example` | Finance, plus student records and class-list approval |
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

Fees: Greenfield's first-term bills were issued on 1 September 2026 (₦5.6m billed, ₦4.55m paid). The Eze family paid
both children's bills in one payment, the Balogun family overpaid by ₦20,000 (kept as credit), the Lawal and
Nwachukwu families have part-paid, and the Musa family has paid nothing yet. The Ibrahim family's cheque was
dishonoured and reversed. A cash payment the bursar entered twice for the Etim family is waiting for the principal
to approve its reversal, and a staff-child exemption for Kelechi Okonkwo is waiting for approval. Second-term fees
are set but no second-term bills are issued, so "Issue bills" can be tried. Crestview has its own bills and one payment.

Announcements: Greenfield has four published notices (second-term resumption to everyone by in-app and SMS, a PTA
meeting for all parents by email, a JSS 1 A excursion from the class teacher Mrs. Ngozi Okafor, and a staff meeting)
and one draft. No messaging provider is connected, so every SMS and email shows as "not sent", with the reason.
Parents open **My children** for each child's attendance, report cards, fees and latest announcements. Crestview's
Starter plan has no announcements.

Payroll and expenses: Greenfield's September, October and November 2026 payrolls are approved and paid; December's
(₦2,060,300 net) was prepared by the bursar and is waiting for the principal's approval, so approving and paying it can
be tried. Staff see their own payslips under **My payslips** once a payroll is approved. There are 18 numbered expenses
this term, including the three salary payments, an unpaid ₦240,000 chair order and one voided duplicate; the September
diesel has a receipt attached. **Expenses, Income and expenditure** compares fee income with spending. Crestview's plan
has neither payroll nor expenses.

Promotion: **Promotion** shows Greenfield's 2025/2026 record, applied when the school moved into 2026/2027 on
14 September 2026. 29 students were promoted and Blessing Okonkwo graduated from SS 3. Ebuka Okoro scored 33 in English,
so the system suggested he repeat Primary 4; the principal promoted him on trial, with a note. The 2026/2027 list opens
in the third term (from 26 April 2027). To try the whole flow, make the third term current in **Classes and subjects**,
create the 2027/2028 session there, then prepare the list, decide each student and move to 2027/2028.

Reports: **Reports** lists what each person may run. The principal sees academic, financial and administrative
reports; the bursar only financial ones; a teacher only academic ones, limited to their own classes. Try **Termly
results (broadsheet)** for Third term, 2025/2026 and Primary 3 A, **Outstanding fees (debtors)** for All terms, or
**Withdrawn and transferred students**, then download it as CSV or PDF. Each download appears in the activity log.
Crestview's plan has no Reports.

Help: **Help** in the menu shows step-by-step instructions for the signed-in person's role, limited to what
their school's plan includes. The **Activity log** holds demo entries for the seeded bills, payments, reversals,
discounts, results, announcements, payroll and expenses, 50 to a page.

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
| `npm run e2e` | **Development only.** Resets the local database, builds the app and clicks through every module in a real browser, as every role, on a computer and a phone. Refuses to run against anything but a database on this computer |
| `npm run db:migrate` | Applies new migrations only, which is safe on a live database |
| `npm run db:reset` | **Development only.** Wipes the database and reloads the demo data |
| `npm run db:backup` | Saves a backup of the local database to `backups/` |
| `npm run db:restore-drill` | Restores a fresh backup into an empty database and checks every table, policy and function |
| `npm run db:setup` | **Production.** Applies migrations, adds plans and creates the first platform admin (see [DEPLOY.md](DEPLOY.md)) |
| `npm run typecheck` / `npm run lint` / `npm run build` | Code checks and production build |

### Quality check report

[`qa/Termly_QA_Report.xlsx`](qa/Termly_QA_Report.xlsx) lists every test per module with its result, every page opened, the bugs found, and a manual checklist for the pilot school. To rebuild it from a fresh run:

```bash
npm run e2e
```

```bash
npx vitest run --reporter=json --outputFile=e2e-results/db-results.json
```

```bash
python e2e/qa_report.py
```

On Windows, install the test browser once first with `npx playwright install chromium`. The report script needs Python with `openpyxl` (`pip install openpyxl`).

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
12. **Fees** (`db/migrations/0005_finance.sql`):
    - bills copy their lines when issued, so changing a fee later never changes a bill already sent;
    - bills, lines, payments, allocations, discounts and reversals are written only by database functions
      that check the person's role; nothing financial can be deleted or edited, by anyone, even the owner role;
    - receipt and bill numbers are gap-free per school and year (a failed payment does not use up a number);
    - a payment's allocations never exceed the payment, a bill is never paid beyond its total, and money can only
      go to bills of the same family account; anything left over is kept as credit;
    - discounts, scholarships and exemptions take effect only once an administrator approves them;
    - a reversal is requested by one person and approved by a different administrator; the payment stays on
      record, marked reversed, and the bills it paid become owing again;
    - bursars and administrators see every account; parents see only their own children's bills, payments and
      statements; teachers see nothing financial; every change is in the activity log.
13. **Announcements** (`db/migrations/0006_messaging.sql`):
    - administrators announce to anyone; a class teacher only to the parents of their own classes this session;
      bursars and parents cannot send;
    - recipients are worked out when it is published, so each person sees only notices addressed to them
      (parents: school-wide, all-parent and their own children's classes); parents never see other recipients;
    - no email, SMS or WhatsApp provider is connected yet: each such delivery is recorded as "not configured"
      (or "no address") and is never shown as sent. The app's database role cannot add or change delivery
      records or connect a provider, and "sent" is only possible with a provider's message id;
    - a published notice cannot be edited or deleted, only withdrawn with a reason, which hides it from
      recipients and keeps the record; people can only change the read mark of their own notifications.
14. **Payroll and expenses** (`db/migrations/0007_payroll_expenses.sql`):
    - administrators and bursars manage pay setup, payroll and expenses; teachers and other staff see only their
      own payslips, and only once the payroll is approved; parents see nothing; bursars cannot see results;
    - a payroll is prepared by one person and approved by a different administrator; payslips are snapshots, so
      later pay changes never alter them, and they can only be edited while the payroll is a draft;
    - paying a payroll records one salary payment per payslip and one "Salaries" expense, in one transaction;
      paid payrolls cannot be changed or cancelled;
    - expense numbers are gap-free per school and year; an expense is never deleted or edited, only marked paid
      once or voided by an administrator with a reason; receipts are checked for type and size and cannot be changed.
15. **Promotion and the new session** (`db/migrations/0008_promotion.sql`):
    - only administrators prepare the list, decide and move the school; a class teacher sees the list for their
      own classes; bursars, parents and other schools see nothing;
    - the list opens in the third term; a decision that differs from the suggestion (or where there is none)
      needs a note; promoted students go to an arm of the next class, repeating students to an arm of the same
      class, and only students in a final class can graduate;
    - the move needs a decision for every student and the session that follows; it closes every class place,
      opens the new ones, marks graduates, copies class subjects (and teachers, if asked) and makes the new
      first term current, all in one transaction. It happens once, and its decisions can never be changed;
    - a term of a later session cannot be made current while students are still in an earlier session's classes.
16. **Reports** (`src/lib/reports`):
    - the page and the CSV and PDF downloads check the role (academic reports: administrators and teachers;
      financial: administrators and bursars; administrative: administrators only) and the plan (Reports, plus the
      report's own features) on the server; anyone else gets a refusal or a 404;
    - every report query runs as the signed-in person under Row-Level Security, so a teacher's reports hold only
      their own students, a bursar can never read results, and another school's records never appear;
    - results reports use only published report cards; CSV cells that start with = + - @ are defused; every
      download is written to the activity log.
17. **Sign-in.**
   - Passwords use Argon2id.
   - The session is a random token in an httpOnly cookie, and only its SHA-256 hash is stored.
   - Five wrong passwords lock an account for 15 minutes.
   - Accounts created by an admin start with a temporary password that must be changed.
   - Resetting a password or removing access signs that person out everywhere.
   - Ten failures for one email or phone, or thirty from one network address, within 15 minutes pause
     sign-in for it, and an unknown account takes as long to refuse as a wrong password.
18. **Launch hardening** (Phase 9):
    - database functions can be run only by `sms_app`, never by `PUBLIC` (or Supabase's `anon` and
      `authenticated` roles); the login-history clean-up runs only as the owner;
    - the app refuses to start its database work if `DATABASE_URL` connects as a login that bypasses
      Row-Level Security (a superuser, the owner or any table owner);
    - pages send a strict Content-Security-Policy, HSTS and anti-framing headers; production connections can
      require TLS with the provider's certificate;
    - every foreign key used for lookups has an index, and long lists (students, bills, payments, expenses,
      activity log) are paged.

`tests/tenant-isolation.test.ts`, `tests/academics.test.ts`, `tests/attendance.test.ts`, `tests/results.test.ts` `tests/finance.test.ts`, `tests/messaging.test.ts`, `tests/payroll.test.ts`, `tests/promotion.test.ts`, `tests/reports.test.ts`, `tests/hardening.test.ts`, `tests/paging.test.ts`, `tests/help.test.ts`, `tests/ai.test.ts` and `tests/import.test.ts` (168 tests) prove these rules against a real database:
cross-school reads and writes, forged contexts, suspended schools, plan changes, feature switches,
activity-log tampering, session hijacking, lockout, teacher and parent scoping, exactly three terms per
session, one current term, admission numbering, protected history, one active enrolment per student, and
the attendance, results, fees, announcement, payroll, expense and promotion rules above.

## Deploying

**[DEPLOY.md](DEPLOY.md)** is the full step-by-step guide for **Supabase** (PostgreSQL) and **Vercel** (the app):
database logins, `npm run db:setup`, environment variables, the custom domain, the health check at
`/api/health`, backups and the restore drill, and a launch checklist. In short: migrations run as the owner
from your own computer, the app gets only the **`sms_app`** connection string, and `db:reset` and the demo
seed are never run against production.

## Project layout

```
db/roles.sql                 one-time database login setup
db/migrations/*.sql          tables, Row-Level Security, triggers and functions (source of truth)
scripts/                     migrate, seed (demo data), reset (development only), setup,
                             backup and restore drill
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
| **4 (done)** | Fees, bills, payments, receipts, discounts, credit, reversals, statements (PDF) |
| **5 (done)** | Parent portal and announcements (in-app; email, SMS and WhatsApp providers to connect later) |
| **6 (done)** | Staff payroll, payslips (PDF), expenses, receipts, income and expenditure |
| **7 (done)** | Promotion rules, promotion decisions, graduation, moving to a new session, arrears on bills |
| **8 (done)** | Reports (academic, financial, administrative) with CSV and PDF downloads, role dashboards |
| **9 (done)** | Security review, sign-in throttling, indexes, paging, health check, backups and restore drill, production setup, in-app Help, deployment guide |
| **10a (done)** | AI assistant add-on: report-card comment drafts for review, usage log, platform connection test |
| **10b (done)** | Importing old class lists from Excel/CSV, or photos read by the AI, with review and correction before saving |
