# Deploying Termly (Supabase + Vercel)

This is the launch checklist. It takes about an hour the first time. You need a
Supabase account (the database), a Vercel account (the website) and, later, a
domain name. Do it from your own computer with this repository cloned and
`npm ci` run.

> **Passwords.** Never paste a database password into a chat, an email, an issue
> or a commit. Type them only into the Supabase dashboard, the Vercel dashboard
> and your local `.env.production.local` file (which git ignores).

Termly uses two database roles, and the difference matters:

| Role | Used by | Can do |
|---|---|---|
| **Owner** (`postgres` on Supabase) | you, from your computer: migrations, setup, backups | everything; bypasses Row-Level Security |
| **`sms_app`** | the website, at runtime | only what Row-Level Security allows; can never see another school's data |

The website must **never** be given the owner connection. It checks this on
start-up and refuses to run if it is (`/api/health` answers 503).

---

## 1. Create the Supabase project

1. In Supabase, create a new project. Choose a strong database password and keep
   it in a password manager. Pick a region close to your schools, and use the
   **same region for Vercel** in step 4 (for Nigeria, London `eu-west-2` is a
   good choice; check what both services offer when you set up).
2. Use the **Pro** plan for a live school: it includes daily backups (see step 6).
3. **Turn off the Data API.** In Project Settings → Data API, switch off "Enable
   Data API" (or remove every exposed schema). Termly never uses it, and
   migration 0009 also removes every right from Supabase's `anon` and
   `authenticated` roles.
4. In Project Settings → Database → SSL configuration, switch on **Enforce SSL**
   and **download the certificate** (you need it in step 4).

## 2. Create the app role

In the Supabase **SQL editor**, run the contents of `db/roles.sql`, with
`CHANGE_ME_app_password` replaced by a new strong password (a different one from
the owner's). This creates `sms_app`. Do not save the edited file.

Use only letters and digits in both database passwords (24 or more characters).
They go inside connection URLs, where characters such as `@ : / ? # %` break the
address unless they are encoded.

## 3. Migrate and create the first platform administrator

On your computer, create `.env.production.local` (git ignores every `.env*`
file):

Save the certificate from step 1 in the repository folder as `supabase-ca.crt`
(git ignores `*.crt`). Then:

```
# Owner connection, for migrations, setup and backups only. From Supabase:
# Connect → Session pooler (works everywhere; "Direct connection" needs IPv6).
DATABASE_OWNER_URL=postgresql://postgres.<project-ref>:<owner password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=./supabase-ca.crt
PLATFORM_ADMIN_NAME=Your Full Name
PLATFORM_ADMIN_EMAIL=you@your-company.com
```

Then:

```bash
npm run db:setup
```

This applies every migration in `db/migrations`, adds the plans and features,
and creates your platform administrator. It prints a **temporary password once**
in the terminal; you must change it at first sign-in. It never loads the demo
schools and never deletes anything, so it is safe to run again after each
update (it only applies new migrations).

**Lost the temporary password, or it is refused? Run `npm run db:admin-password`. It
shows the recent sign-in attempts for `PLATFORM_ADMIN_EMAIL` (wrong password, unknown
email), clears any lockout, signs the account out everywhere and prints a new temporary
password once.

Demo data for a test school: create the school on the platform (Premium plan), then run
`npm run db:demo-school -- <SHORT CODE>`. It fills that empty school with classes, staff,
students, attendance, results, fees, payroll and announcements, using the school's own
administrator as the principal, and adds six demo logins (`…@<code>.demo.example`) with one
password printed once. The data cannot be removed later, so use a school account meant for
testing.

For an Islamic school, add `--islamic`: `npm run db:demo-school -- <SHORT CODE> --islamic`. The
same records, with Muslim families and pupils, mostly Muslim staff (two Christian teachers), two
Islamic Studies teachers, and Qur'an, Arabic and Islamic Studies for every JSS and SS pupil.

Never run `npm run db:reset` or `npm run db:seed` against production.** Both
refuse to run with `NODE_ENV=production`, but do not rely on that: keep the
production URL only in `.env.production.local`, never in `.env.local`.

## 4. Create the Vercel project

1. In Vercel, import the GitHub repository `nexlidskills/school_management_repo`.
   Framework: Next.js (detected). Build command and output: the defaults.
2. Settings → Functions → set the region to match Supabase.
3. Settings → Environment Variables (Production), add:

| Name | Value |
|---|---|
| `DATABASE_URL` | The `sms_app` connection through Supabase's **transaction pooler**: `postgresql://sms_app.<project-ref>:<sms_app password>@aws-0-<region>.pooler.supabase.com:6543/postgres`. Supabase → Connect → Transaction pooler shows the host; replace the user with `sms_app.<project-ref>`. |
| `DATABASE_CA_CERT` | The whole certificate file downloaded in step 1 (paste it as is, including the BEGIN/END lines). With it, the connection is encrypted and Supabase's identity is checked. Do not also add `sslmode` to `DATABASE_URL`. |
| `DB_POOL_MAX` | `3` (each serverless instance keeps a small pool; the pooler multiplexes them) |

   Do **not** add `DATABASE_OWNER_URL` to Vercel.
4. Deploy. Then open `https://<your-project>.vercel.app/api/health`. It should
   show `{"status":"ok","database":"ok","schema":"0015_platform_school_stats.sql",...}`.
   A 503 means the website cannot reach the database as `sms_app`: check the
   user name (`sms_app.<project-ref>`), the password and the certificate.
5. Sign in at `/login` with your platform administrator, change the password,
   and create the first real school under **Schools**.

## 4b. Phone notifications (free)

Termly can send notifications to phones where people turned them on (Android,
and iPhone once Termly is on the Home Screen). They go through Google's and
Apple's own push services at no cost. The server needs one key pair, made once:

1. On your computer, in the project folder, run `npx web-push generate-vapid-keys`.
   It prints a **Public Key** and a **Private Key**. Never paste the private key
   into a chat, a document or the repository.
2. Vercel → Settings → Environment Variables → add `VAPID_PUBLIC_KEY` and
   `VAPID_PRIVATE_KEY` (mark the private one **Sensitive**), for Production.
3. Redeploy. Each person turns notifications on from the 🔔 button in Termly.

Keep the same keys: if they are changed, everyone has to turn notifications on again.

## 4a. The AI assistant (optional add-on)

The AI assistant drafts report-card comments for teachers to check. It uses
Anthropic's Claude API. Nothing else is needed outside Termly.

1. Create an account at **console.anthropic.com**, add billing (a card and
   some prepaid credit), then **API keys → Create key**. Copy the key once.
   Never paste it into a chat, a document or the repository.
2. Vercel → Settings → Environment Variables → add `ANTHROPIC_API_KEY` with
   the key, **Production** only, marked **Sensitive**. Optional:
   `TERMLY_AI_MODEL` to use a model other than the default.
3. Redeploy. Then on the platform's **Schools** page, press **Test AI
   connection**. It sends one tiny message (no school data) and says which
   model answered.
4. The AI assistant is in no plan. For each school that buys it, open the
   school and switch **AI assistant** to *On*. Each school's monthly use
   (requests, drafts, tokens) is shown on that school's page.

What is sent: for each student without a comment, their first name, gender,
subject totals and grades, average, position (if the school shows positions),
attendance percentage and last term's average. Never surnames, admission
numbers, birthdays, parents or fees. Drafts are kept separately and only
become comments when the teacher edits and saves them. Anthropic does not use
API data to train its models; with the default model, requests are kept by
Anthropic for up to 30 days.

With the AI assistant, schools can also import old class lists from photos of
the register (Students → Import a list). The photo is sent to the AI to be read;
nothing is saved until a person has checked every row. Excel and CSV lists are
read by Termly itself and need no AI. At most 40 AI reads per school per day.

Cost: roughly 5 to 20 US cents per class per run of comments, and a few cents per photo. Each class can be drafted at
most 6 times a day per comment type.

## 5. Custom domain

Vercel → Settings → Domains → add your domain (for example `app.yourbrand.ng`)
and create the DNS records Vercel shows at your domain registrar. HTTPS
certificates are automatic. Termly already sends HSTS, a Content Security
Policy and the other security headers.

## 6. Backups and the restore drill

* **Supabase daily backups** (Pro plan, kept 7 days) are the first line. Add
  Point-in-Time Recovery if a school needs to be able to go back to any minute.
* **Your own copy**, weekly and before every migration, kept off Supabase
  (photos and receipts are stored in the database, so they are included):

  ```bash
  npm run db:backup:prod
  ```

  This writes `backups/termly-<database>-<date>.dump` (git-ignored). Store it
  encrypted somewhere else (for example an encrypted drive or a private bucket).
  Your `pg_dump` must be at least the server's version (Supabase shows it under
  Database → Settings).
* **Restore drill, every quarter.** A backup is only proven by restoring it.
  Create an empty database (a local one: `sudo -u postgres createdb -O sms_owner
  termly_drill`, with `db/roles.sql` run on that server; or a spare Supabase
  project), then:

  ```bash
  DATABASE_OWNER_URL=<production owner URL> \
  RESTORE_DRILL_URL=<owner URL of the empty database> \
  RESTORE_DRILL_APP_URL=<sms_app URL of the empty database> \
  npm run db:restore-drill
  ```

  It backs up, restores into the empty database and checks that every table has
  the same number of rows, the migrations and policies all came back, Row-Level
  Security is on everywhere, and that a principal on the restored copy still sees
  only their own school. The report is saved in `backups/`. (The first drill, on
  the demo database, passed: 87 tables and 7,693 rows restored in about a second.)

## 7. Housekeeping

* Sign-in history is kept 12 months. In the Supabase SQL editor, enable the
  `pg_cron` extension once and schedule the clean-up:

  ```sql
  select cron.schedule('termly-prune-logins', '17 3 * * 0', 'select app.prune_login_events()');
  ```

* Point an uptime monitor (for example UptimeRobot or Better Stack) at
  `/api/health`.
* Watch Vercel's function logs. Error pages show a short reference code that
  matches the log entry.

## 8. Updating a live system

1. Merge the change to `main` (CI runs type checks, lint, all tests and a build).
2. If it adds a migration: `npm run db:backup:prod`, then `npm run db:setup`
   (applies only the new migrations, each in its own transaction).
3. Vercel deploys `main` automatically. Check `/api/health` shows the new
   schema version.

Write migrations so the previous website version keeps working while the new
one deploys (add columns and tables; remove old ones in a later release).

## Launch checklist

- [ ] Supabase: Pro plan, Data API off, Enforce SSL on, certificate downloaded
- [ ] `sms_app` created with its own strong password
- [ ] `npm run db:setup` done; platform admin password changed at first sign-in
- [ ] Vercel: `DATABASE_URL` (sms_app via transaction pooler), `DATABASE_CA_CERT`, `DB_POOL_MAX`; no owner URL
- [ ] `/api/health` shows `ok` and the latest schema
- [ ] Custom domain added; HTTPS working
- [ ] First backup taken and a restore drill passed
- [ ] Login clean-up scheduled; uptime monitor on `/api/health`
- [ ] Plan prices set; the product name decided
- [ ] Each school's privacy notice covers its students' and parents' data (NDPA 2023)

## Privacy notice contact

The privacy notice at `/privacy` is public, and is linked from the sign-in page and Help.
Its contact line comes from `TERMLY_CONTACT`. Vercel → Settings → Environment Variables →
add `TERMLY_CONTACT` (for example `0806 000 0000 (call or WhatsApp)` or a support email),
for Production, then redeploy. Without it, the page tells people to contact their school.
