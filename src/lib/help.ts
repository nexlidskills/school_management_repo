import type { FeatureKey } from "@/lib/features";
import type { SchoolRole } from "@/lib/permissions";

/**
 * The user guide. Each topic says who it is for and which plan feature it
 * needs, so a person only reads about what they can actually do.
 */
export type HelpTopic = {
  id: string;
  title: string;
  roles: (SchoolRole | "platform")[];
  feature?: FeatureKey;
  intro?: string;
  steps: string[];
  note?: string;
};

export const HELP: HelpTopic[] = [
  // ---------------------------------------------------------------- everyone
  {
    id: "signing-in", title: "Signing in and your password", roles: ["school_admin", "bursar", "teacher", "parent", "platform"],
    steps: [
      "Sign in with your email address or your phone number (for example 0803 555 0111) and your password.",
      "The first time, you sign in with the temporary password your school gave you and then choose your own: at least 8 characters, with a letter and a number.",
      "To change your password later, choose Password at the top of any page. Changing it signs you out on your other devices.",
      "After 5 wrong passwords your account is paused for 15 minutes. If you have forgotten your password, ask your school administrator to reset it; they will give you a new temporary password.",
      "If you work in more than one school, choose Switch school at the top to move between them. Each school's information stays completely separate.",
    ],
  },
  // ---------------------------------------------------------------- principal
  {
    id: "year-setup", title: "Setting up the school year", roles: ["school_admin"], feature: "academics",
    intro: "Do this once at the start of each session, before teachers take registers or enter scores.",
    steps: [
      "Classes and subjects → create the session (for example 2026/2027) with the dates of its three terms and the date the next session begins.",
      "Make the first term current. Only the current term takes attendance and scores.",
      "Add or check classes (Nursery 1 to SS 3) and their arms (A, B, …), each with a capacity, and the subjects you teach.",
      "Choose the subjects each class takes this session, then assign a class teacher to each arm and a teacher to each subject.",
      "At the end of a term, move to the next term from the same page. At the end of the session, use Promotion (below).",
    ],
  },
  {
    id: "staff", title: "Staff and sign-ins", roles: ["school_admin"], feature: "academics",
    steps: [
      "Staff → add each staff member with their position, department and employment details.",
      "To let someone sign in, open their record and give them a sign-in as a teacher, bursar or administrator. Termly shows a temporary password once: give it to them in person.",
      "Users and roles lists everyone who can sign in. From there you can reset a password or remove someone's access; they are signed out at once.",
      "When someone leaves, mark them as left with the date. Their records and history are kept.",
    ],
  },
  {
    id: "students", title: "Admitting and managing students", roles: ["school_admin"], feature: "academics",
    steps: [
      "Students → Admit a student. Termly gives the next admission number automatically.",
      "Link the student to a family and add parents or guardians with their phone numbers. Brothers and sisters share one family, so their fees can be paid together.",
      "Place the student in a class arm for the current session.",
      "To let a parent use the parent portal, open the guardian and give them portal access. They see only their own children.",
      "When a student leaves, record a transfer, withdrawal or graduation with the date and reason. Nothing is deleted: their results, attendance and fees stay on record, and a student can be readmitted later.",
    ],
  },
  {
    id: "attendance-admin", title: "Attendance", roles: ["school_admin"], feature: "attendance",
    steps: [
      "Class teachers take a register each school day. The dashboard shows how many registers have been taken today.",
      "Attendance → Summary shows each student's attendance for any class and period. Attendance = (present + late) ÷ (days marked − excused).",
      "Students below the school's warning level (75% unless you change it) are flagged in red.",
      "Attendance → Holidays and settings: add public holidays and school closures so they are not counted as school days, and change the warning level.",
    ],
  },
  {
    id: "results-admin", title: "Results and report cards", roles: ["school_admin"], feature: "results",
    steps: [
      "Results → Settings: check the assessment scheme (for example two CAs and an exam), the grading scale and, per level, whether positions are shown.",
      "Subject teachers enter scores and submit each subject. The class teacher accepts each subject or returns it for correction, adds comments and ratings, and submits the class.",
      "Results → Approvals: review each submitted class, then approve it. Approving locks the scores.",
      "Publish the approved class to create the report cards. Parents see them straight away in the portal, and you can download each card as a PDF.",
      "To print, open the class under Results: tick the students you want (or none for the whole class) and choose Print or Download. You get one PDF with a report card on each page.",
      "If a published result is wrong, reopen the class. The correction creates a new version of the report card; the earlier version is kept.",
    ],
  },
  {
    id: "fees-admin", title: "Fees: approvals and oversight", roles: ["school_admin"], feature: "finance",
    steps: [
      "The bursar sets up fees and records payments (see the bursar's section). The dashboard and Fees page show billed, paid and outstanding for the term.",
      "Discount requests (for example a sibling or staff-child discount) wait for your approval under Fees → Discounts.",
      "A payment is never edited or deleted. If one was recorded wrongly, the bursar requests a reversal and you approve or refuse it, with a reason.",
      "Reports → Outstanding fees (debtors) lists every pupil who owes, largest first, with the parent's name and phone number to call.",
      "From that list, Remind parents who owe sends a polite reminder to only those parents, in the app and as a phone notification. Each parent sees their own child's balance. Families with no parent sign-in are listed for you to call.",
    ],
  },
  {
    id: "announcements-admin", title: "Announcements", roles: ["school_admin"], feature: "messaging",
    steps: [
      "Announcements → New: write the notice and choose who receives it (everyone, all parents, all staff, or particular classes).",
      "Save it as a draft or publish it. People see it in Termly with a count of unread notices, and you can see who has read it.",
      "No email, SMS or WhatsApp provider is connected yet. If you tick those channels, Termly records each message as not sent, so you can see who still needs to be told another way. It never pretends a message went out.",
    ],
  },
  {
    id: "payroll-admin", title: "Payroll and expenses: approvals", roles: ["school_admin"], feature: "hr_payroll",
    steps: [
      "The bursar prepares each month's payroll from the salary structures and each staff member's pay.",
      "Payroll → open the month and check it, then approve it. Someone other than the person who prepared it must approve it, so a school needs two people for payroll.",
      "Once paid, the bursar marks it paid; the salaries are recorded as an expense automatically and staff can see their payslips.",
      "Only an administrator can void an expense, with a reason. Voided expenses stay on record.",
    ],
  },
  {
    id: "promotion", title: "End of session: promotion and moving on", roles: ["school_admin"], feature: "academics",
    steps: [
      "In the third term, open Promotion and prepare the list. Termly suggests promote, repeat or graduate for each student from their published results and your school's rules (Promotion → Rules).",
      "Accept the suggestions or decide each student yourself. A decision that differs from the suggestion needs a short note.",
      "Create the next session (Classes and subjects), then choose Move to the new session. Students go into their new classes, graduates are marked, class subjects (and teachers, if you choose) are copied, and the new first term becomes current.",
      "The move happens once and cannot be undone, so check the list first. Unpaid fees from the old session are shown as arrears on the new bills.",
    ],
  },
  {
    id: "reports-admin", title: "Reports and the activity log", roles: ["school_admin"], feature: "reports",
    steps: [
      "Reports lists academic, financial and administrative reports. Choose the filters (session, term, class, dates, student), view the report, then download it as CSV (for Excel) or PDF.",
      "Every download is recorded in the activity log.",
      "Activity log shows every important action in the school: who did what and when. Entries cannot be changed or deleted by anyone.",
    ],
  },
  {
    id: "school-settings", title: "School settings", roles: ["school_admin"],
    steps: [
      "School settings holds the school's name, address, contact details and motto, which appear on report cards, bills and receipts.",
      "Your plan decides which parts of Termly your school has. The dashboard lists them; contact the Termly team to add one.",
    ],
  },
  // ---------------------------------------------------------------- bursar
  {
    id: "fees-setup", title: "Setting up fees and issuing bills", roles: ["bursar", "school_admin"], feature: "finance",
    steps: [
      "Fees → Setup: create fee items (tuition, levies, books, uniform, transport, …).",
      "Set the amount of each item for each class and term. Copy last term's amounts to save time.",
      "Optional items (such as transport) are added only for the students who take them.",
      "Issue the term's bills for every class at once, or one student at a time. A bill keeps the amounts it was issued with.",
      "To add a one-off charge to a bill, open the bill. A bill issued by mistake can be cancelled with a reason; it is never deleted.",
    ],
  },
  {
    id: "payments", title: "Recording payments and receipts", roles: ["bursar", "school_admin"], feature: "finance",
    steps: [
      "Fees → Payments → Record a payment: find the student, enter the amount, date, method (cash, bank transfer, POS, …) and the bank reference.",
      "Leave the amounts against the bills empty and Termly pays the oldest bills first, or put amounts against particular bills. Part payments are fine. Anything not put against a bill is kept as credit on the family's account.",
      "Each payment gets a receipt number; download or print the receipt as a PDF.",
      "If a payment was recorded wrongly, request a reversal with the reason. An administrator approves it. The original payment and the reversal both stay on record.",
      "Discounts: request one for a student (an amount or a percentage of a fee); it applies once an administrator approves it.",
      "Fees → Accounts shows a family's statement (bills, payments and balance), which you can download as a PDF.",
    ],
  },
  {
    id: "expenses", title: "Expenses", roles: ["bursar", "school_admin"], feature: "expenses",
    steps: [
      "Expenses → Record an expense with its category, payee, amount and date, and attach the receipt (a photo or PDF up to 2 MB).",
      "Mark it paid when the money goes out. An expense cannot be edited; if it is wrong, ask an administrator to void it and record it again.",
      "Expenses → Income and expenditure compares fee income with spending for any period.",
    ],
  },
  {
    id: "payroll", title: "Preparing payroll", roles: ["bursar"], feature: "hr_payroll",
    steps: [
      "Payroll → Salary structures: set the pay components (basic, allowances, deductions) for each grade.",
      "Give each staff member a structure and their bank details, with any personal additions or deductions.",
      "Each month, prepare the payroll and check every payslip. An administrator then approves it.",
      "After paying the staff, mark the payroll paid and download the bank transfer list (CSV). Salaries are recorded as an expense automatically.",
      "Termly does not yet calculate PAYE tax automatically; add it as a deduction.",
    ],
  },
  {
    id: "reports-bursar", title: "Financial reports", roles: ["bursar"], feature: "reports",
    steps: [
      "Reports shows the financial reports: fees billed and collected by term, debtors (with each parent's phone number, largest debt first), payment history for any dates, statements, income and expenditure, and salaries.",
      "From the debtors list, Remind parents who owe sends a polite fee reminder to only those parents, in the app and as a phone notification. Each parent sees their own child's balance. You can see who has read it, and withdraw it if it was sent by mistake.",
      "Download any of them as CSV (for Excel) or PDF. Downloads are recorded in the activity log.",
      "Bursars cannot see or change results.",
    ],
  },
  // ---------------------------------------------------------------- teacher
  {
    id: "teacher-classes", title: "Your classes", roles: ["teacher"], feature: "academics",
    steps: [
      "Your dashboard lists the classes you teach this session, as class teacher or subject teacher, with what needs doing today.",
      "You can see only the students in your own classes.",
    ],
  },
  {
    id: "register", title: "Taking the register", roles: ["teacher"], feature: "attendance",
    steps: [
      "As a class teacher, choose Take register on the dashboard (or under Attendance) each school day.",
      "Everyone starts as present: mark who is absent, late or excused (with a note if you like), then save. To correct a register, open it again, change it and save.",
      "Attendance → Summary shows each student's attendance for the term. Students below the warning level are shown in red.",
    ],
  },
  {
    id: "scores", title: "Entering scores", roles: ["teacher"], feature: "results",
    steps: [
      "Results lists the subjects you teach in each class. Open a subject to enter each student's CA and exam scores. Termly totals and grades them.",
      "Save as often as you like. You can also download the score sheet as CSV, fill it in, and import it.",
      "When the subject is complete, submit it to the class teacher. If it comes back marked Returned for correction, fix it and submit again.",
    ],
  },
  {
    id: "class-teacher", title: "As class teacher: report cards", roles: ["teacher"], feature: "results",
    steps: [
      "Results → your class: accept each submitted subject, or return it to the subject teacher with the reason.",
      "Add your comment for each student and their ratings (punctuality, neatness, …).",
      "When every subject is accepted, submit the class to the principal for approval. The principal publishes the report cards.",
      "Once published, open your class under Results to print report cards: tick the students you want, or leave them all unticked for the whole class, then choose Print or Download. Each student's card also has its own Print and Download buttons.",
    ],
  },
  {
    id: "import-students", title: "Importing old class lists", roles: ["school_admin", "bursar"], feature: "academics",
    steps: [
      "Students → Import a list. Upload an Excel (.xlsx) or CSV file. Headings such as Surname, First name, Gender, Date of birth, Class, Parent name and Parent phone are recognised; one Excel tab per class works too. Download the template if you are starting a new list.",
      "With the AI assistant, you can also upload photos of the class register (one page per photo, flat and well lit).",
      "Every student appears in a table. Correct names, choose missing genders and classes, and remove rows you do not want. Rows marked in amber need a look: for example a gender the AI suggested from the first name, or handwriting it was unsure of.",
      "Press Import. All the rows are saved together into the current session, or none if a row still has a problem. Dates of birth, parents and photos can be added later on each student's page.",
    ],
  },
  {
    id: "class-lists-approve", title: "Approving class lists from teachers", roles: ["school_admin", "bursar"], feature: "academics",
    steps: [
      "Class teachers can send the list of their own class. When one is waiting, the dashboard says so: choose Review (or Students → Import a list → Class lists from teachers).",
      "Open the list and check every row: names, gender and date of birth. Rows marked in amber may be a child the school already has. Correct anything by typing in the boxes.",
      "Press Approve and admit. The students, their families and admission numbers are created together, in the teacher's class. Who sent and who approved is kept in the activity log.",
      "If the list needs redoing, press Send back to the teacher and say why. Nothing is saved.",
    ],
  },
  {
    id: "class-list-send", title: "Sending your class list", roles: ["teacher"], feature: "academics",
    steps: [
      "Class teachers only: Dashboard → Send class list (or Students → Send your class list). Your class is already chosen; you cannot send a list for another class.",
      "Upload an Excel or CSV list, or a photo of the register if your school has the AI assistant. Check and correct every row, add a note for the office if you like, then press Send for approval.",
      "Nothing is saved as students until the principal, a school administrator or the bursar approves it. Until then you can open the list under Lists you have sent to correct it, or withdraw it.",
      "If the office sends it back, the reason is shown. Correct the list and send it again.",
    ],
  },
  {
    id: "ai-comments", title: "Drafting comments with the AI assistant", roles: ["teacher", "school_admin"], feature: "ai_assist",
    steps: [
      "Results → the class → Comments and ratings. Under AI assistant, choose Draft class teacher's comments with AI (the principal can also draft the principal's comments).",
      "The AI writes a draft only for students who have no comment yet, from their subject results, average, position and attendance. Only first names and results are sent.",
      "Each draft appears in the comment box, marked AI draft. Read every one, make sure it is true for that student, and edit it in your own words.",
      "Nothing is saved until you press Save comments and ratings. Discard drafts throws away the ones you do not want.",
    ],
  },
  {
    id: "phone-app", title: "Termly on your phone", roles: ["school_admin", "bursar", "teacher", "parent"],
    steps: [
      "Android: open Termly in Chrome and tap Install Termly on the dashboard (or Chrome's menu → Install app). Termly then has its own icon in your apps.",
      "iPhone or iPad: open Termly in Safari, tap the Share button, then Add to Home Screen.",
      "It opens full screen like an app and updates by itself. Your pupils' and parents' information is not stored on the phone.",
      "If the network drops while you save, for example a register, keep the page open: it is sent as soon as the network returns. With no network at all, Termly shows a No network page.",
    ],
  },
  {
    id: "phone-notifications", title: "Notifications on your phone", roles: ["school_admin", "bursar", "teacher", "parent"],
    steps: [
      "Tap the bell (🔔) at the top of Termly, then Turn on notifications, and allow them when the phone asks.",
      "On iPhone, add Termly to the Home Screen first and open it from that icon; iPhone only allows notifications there.",
      "Parents are told when a child is marked absent, a payment is recorded, a report card is published or the school sends an announcement. Staff are told when something is waiting for them or sent back to them.",
      "Press Send a test to check. Turn it on separately on each phone; turn it off before handing a phone to someone else.",
    ],
  },
  {
    id: "branding", title: "Your school's logo and colour", roles: ["school_admin"],
    steps: [
      "School settings → Logo and colour. Pick one of the colours or choose Any colour, then choose your logo file (PNG with a transparent background looks best; JPEG also works).",
      "The preview shows how the side menu and documents will look. Press Save logo and colour.",
      "Your logo and school name then show in the side menu for all your staff and parents, and on report cards, bills, receipts, statements, payslips and downloaded reports.",
      "Termly makes the colour a little darker or lighter where needed so writing stays easy to read. Choose Termly teal to go back to the default, or tick Remove the logo.",
    ],
  },
  {
    id: "teacher-other", title: "Announcements, reports and payslips", roles: ["teacher"],
    steps: [
      "Announcements shows notices for staff. As a class teacher you can also send a notice to your class's parents.",
      "Reports gives class lists, attendance and results reports for your own classes, which you can download.",
      "Promotion shows the end-of-session decisions for your class (the principal decides).",
      "My payslips shows your payslips once the school has approved the payroll.",
    ],
  },
  // ---------------------------------------------------------------- parent
  {
    id: "parent", title: "Using the parent portal", roles: ["parent"],
    steps: [
      "Home shows each of your children: their class, attendance this term, school fees and report cards.",
      "Open a child to see their attendance day by day and their published report cards, which you can download as PDF.",
      "School fees shows each bill and what is still to pay. Download bills, receipts and your family statement as PDF. Pay the school as you normally do; the bursar records the payment and your receipt appears here.",
      "Announcements shows notices from the school.",
      "You can see only your own children. If a child is missing or a detail is wrong, contact the school.",
    ],
  },
  // ---------------------------------------------------------------- platform
  {
    id: "platform", title: "Running Termly (platform administrators)", roles: ["platform"],
    steps: [
      "Schools lists every school with its plan, status and subscription end date.",
      "Add a school: enter its details, choose its plan and create its first administrator. The temporary password is shown once; give it to the school in person or by phone, never by email.",
      "Open a school to change its plan or status, or to switch a feature on or off for that school alone. Suspending a school stops its users signing in; its data is kept.",
      "If a school administrator is locked out and no other administrator at the school can reset them, open the school and press Reset password beside their name. Give the new temporary password in person or by phone, never by email; they must choose their own when they sign in.",
      "Platform activity shows actions across all schools.",
      "Platform administrators manage school accounts. They see a school's records only if they are also given a sign-in at that school.",
      "Deployment, backups and the restore drill are described in DEPLOY.md in the code repository.",
    ],
  },
];

export function topicsFor(role: SchoolRole | "platform", features: Set<string>) {
  return HELP.filter((t) => t.roles.includes(role) && (!t.feature || features.has(t.feature)));
}
