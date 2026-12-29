import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Privacy notice" };

/** Updated by hand whenever this notice changes. */
const UPDATED = "29 December 2026";

/**
 * Public page (no sign-in): what Termly keeps, why, who sees it and people's
 * rights under the Nigeria Data Protection Act 2023. The contact line comes
 * from TERMLY_CONTACT (set in the hosting settings), so no contact details
 * live in the code.
 */
export default function PrivacyPage() {
  const contact = process.env.TERMLY_CONTACT?.trim();
  return (
    <main className="mx-auto max-w-[72ch] px-5 py-10 md:py-14">
      <Link href="/login" className="text-sm text-teal underline">← Termly sign-in</Link>
      <h1 className="mt-4 mb-1 text-3xl md:text-4xl">Privacy notice</h1>
      <p className="mb-8 text-sm text-muted">Last updated {UPDATED}</p>

      <div className="grid gap-7 leading-relaxed">
        <Part title="Who we are">
          <p>Termly is a school management system used by schools in Nigeria. Each school decides what records it keeps in Termly and why: under the Nigeria Data Protection Act 2023 the school is the <b>data controller</b>. Termly keeps and processes those records for the school, as its <b>data processor</b>, and only on its instructions.</p>
          <p>If you are a parent, pupil or member of staff, your school is the first place to ask about your records.</p>
        </Part>

        <Part title="What we keep">
          <ul className="list-disc pl-5">
            <li><b>Pupils:</b> name, date of birth, gender, admission number, class, attendance, scores, results, report cards and teachers&apos; comments.</li>
            <li><b>Parents and guardians:</b> name, phone number, email address if given, and which children they are linked to; school fees billed, payments and receipts.</li>
            <li><b>Staff:</b> name, role, phone number and email address; for schools that use payroll, salary, deductions, payslips and bank account details.</li>
            <li><b>Use of Termly:</b> sign-ins, and a record of important changes (who changed what, and when), so mistakes and misuse can be traced.</li>
            <li><b>Phone notifications:</b> if you turn them on, the address your phone gives us to deliver them.</li>
          </ul>
        </Part>

        <Part title="Why we keep it">
          <p>Only to run the school: registers, results and report cards, fees and receipts, payroll, announcements, and showing parents their own children&apos;s records. Termly never sells personal data, never uses it for advertising, and never shares it with other schools.</p>
        </Part>

        <Part title="Who can see it">
          <ul className="list-disc pl-5">
            <li><b>Your school&apos;s users</b>, each only as far as their role allows. For example, a class teacher sees their own classes, and the bursar sees fees.</li>
            <li><b>Parents</b> see only their own children.</li>
            <li><b>No other school.</b> Each school&apos;s records are kept apart by the database itself.</li>
            <li><b>The Termly team</b> sees counts (such as how many pupils a school has), not pupils&apos; records, except when a school asks us to help with a specific problem.</li>
          </ul>
        </Part>

        <Part title="Companies that help us run Termly">
          <p>Termly&apos;s database and website are hosted by <b>Supabase</b> and <b>Vercel</b>, whose servers may be outside Nigeria. They keep the data for us and may not use it for anything else.</p>
          <p>If a school chooses to use Termly&apos;s AI features, the records needed for that task are sent to <b>Anthropic</b>, which provides the AI: a pupil&apos;s first name, gender, results and attendance percentage to draft a report-card comment (never a surname, admission number or date of birth), or the photo or file a school imports. Schools that don&apos;t use these features send nothing to Anthropic.</p>
          <p>Phone notifications are delivered by the phone&apos;s own notification service (for example Google or Apple).</p>
        </Part>

        <Part title="How we protect it">
          <p>Connections are encrypted. Passwords are stored scrambled, never in plain text, and accounts lock after repeated wrong passwords. Approved results and payments cannot be deleted, and every correction is recorded with who made it. If records may have been seen by someone who should not see them, we tell the school promptly.</p>
        </Part>

        <Part title="How long we keep it">
          <p>For as long as the school uses Termly, because results, fees and receipts are part of a pupil&apos;s school history. When a school stops using Termly, it gets a copy of its records, and we then delete them, except what the law requires us to keep. Copies in backups are removed as the backups expire.</p>
        </Part>

        <Part title="Your rights">
          <p>You can ask to see the records kept about you or your child, to correct them, to have them deleted where the school no longer needs them, or to object to how they are used. Ask your school first; Termly helps the school answer. You can also complain to the Nigeria Data Protection Commission.</p>
        </Part>

        <Part title="Cookies">
          <p>Termly uses one cookie, to keep you signed in. It is needed for Termly to work and is not used for tracking or advertising.</p>
        </Part>

        <Part title="Contact">
          <p>{contact ? <>For questions about this notice, contact Termly: {contact}.</> : <>For questions about this notice, contact your school, which can reach the Termly team.</>}</p>
        </Part>
      </div>
    </main>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-2">
      <h2 className="text-xl">{title}</h2>
      {children}
    </section>
  );
}
