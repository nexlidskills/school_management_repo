# Termly: school management for Nigerian schools

Termly is a multi-school (SaaS) school management system for nursery, primary and secondary schools.
Each school has its own private records, users, classes, fees and reports, and **no school can see
another school's data**. PostgreSQL enforces this, not only the screens.

> **Status: Phase 0 (foundation) is complete.** Phase 0 covers sign-in, roles, school isolation, plans
> and feature switches, the activity log and the platform admin area. The school modules (students,
> attendance, results, fees and the rest) arrive in the phases listed under [Roadmap](#roadmap).

## Demo accounts

After `npm run db:reset`, every demo account uses the password **`Termly2026!`**. All people and
schools are fictional.

| Who | Sign in with | What they show |
|---|---|---|
| Platform administrator | `platform@termly.example` | All schools, plans, feature switches, suspending a school |
| Principal, Greenfield (Premium plan) | `principal@greenfield.example` | Full school administration |
| Bursar, Greenfield | `bursar@greenfield.example` | Finance-only menu |
| Teachers, Greenfield | `ngozi.okafor@greenfield.example`, `tunde.bakare@greenfield.example` | Teacher menu |
| Parent, Greenfield | `0803 555 0111` (phone) or `eze.family@example.com` | Signing in with a phone number |
| Parent at **two** schools | `adeyemi.family@example.com` | One login, chooses a school, sees each one separately |
| Principal, Crestview (Starter plan plus Fees add-on) | `head@crestview.example` | Fewer features on a smaller plan |
| Head teacher, St. Bridget's (suspended) | `head@stbridgets.example` | Sign-in refused while the school is suspended |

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
   hide modules a school lacks. `app.enforce_feature()` triggers will make the database refuse writes to
   those modules as each module is built.
6. **Sign-in.**
   - Passwords use Argon2id.
   - The session is a random token in an httpOnly cookie, and only its SHA-256 hash is stored.
   - Five wrong passwords lock an account for 15 minutes.
   - Accounts created by an admin start with a temporary password that must be changed.
   - Resetting a password or removing access signs that person out everywhere.

`tests/tenant-isolation.test.ts` proves these rules against a real database: cross-school reads and
writes, forged contexts, suspended schools, plan changes, feature switches, activity-log tampering,
session hijacking and lockout.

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
src/app/(school)/            the school app: dashboard, users and roles, settings, activity log
src/app/platform/            platform administration
tests/                       database security tests
```

## Roadmap

| Phase | Scope |
|---|---|
| **0 (done)** | Foundation: schools, plans, feature switches, users and roles, sign-in, isolation, activity log, platform admin |
| 1 | Sessions and terms, classes and arms, subjects, staff records, students, guardians and families, admissions |
| 2 | Attendance |
| 3 | Assessment setup, score entry, result approval, report cards (PDF) |
| 4 | Fees, invoices, payments, receipts, reversals, statements |
| 5 | Parent portal and announcements |
| 6 | Staff payroll and expenses |
| 7 | Promotion and moving to a new session |
| 8 | Reports and dashboards |
| 9 | Security review and launch preparation |
