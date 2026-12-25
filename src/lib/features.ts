import type { Permission, SchoolRole } from "./permissions";

/** Feature switches. Keys match the `features` table. */
export type FeatureKey =
  | "academics"
  | "attendance"
  | "results"
  | "finance"
  | "expenses"
  | "hr_payroll"
  | "parent_portal"
  | "messaging"
  | "reports"
  | "ai_assist";

export type ModuleDef = {
  slug: string;
  label: string;
  feature: FeatureKey | null;
  permission: Permission;
  altPermission?: Permission;
  roles?: SchoolRole[];
  phase: number; // development phase that delivers it
  blurb: string;
  href?: string; // set once the module is built; otherwise /m/<slug> shows a placeholder
};

/** Every module of the school app, in menu order. */
export const MODULES: ModuleDef[] = [
  { slug: "students", label: "Students", feature: "academics", permission: "students.view", phase: 1, href: "/students", blurb: "Admissions, student profiles, parents and guardians, transfers and withdrawals." },
  { slug: "academics", label: "Classes and subjects", feature: "academics", permission: "academics.manage", phase: 1, href: "/academics", blurb: "Sessions and terms, classes and arms, subjects and teacher assignments." },
  { slug: "promotion", label: "Promotion", feature: "academics", permission: "promotion.manage", altPermission: "promotion.view", phase: 7, href: "/promotion", blurb: "End-of-session promotion, repeating and graduation, and moving to the new session." },
  { slug: "staff", label: "Staff", feature: "academics", permission: "staff.manage", phase: 1, href: "/staff", blurb: "Staff records, departments and positions, sign-ins and employment history." },
  { slug: "attendance", label: "Attendance", feature: "attendance", permission: "attendance.view", phase: 2, href: "/attendance", blurb: "Daily class registers, staff attendance and attendance summaries." },
  { slug: "results", label: "Results", feature: "results", permission: "scores.enter", phase: 3, href: "/results", blurb: "Score entry, class review, approval and report cards." },
  { slug: "fees", label: "Fees and payments", feature: "finance", permission: "finance.view", phase: 4, href: "/fees", blurb: "Fee setup, invoices, payments, receipts, reversals and statements." },
  { slug: "children", label: "My children", feature: "parent_portal", permission: "children.view", phase: 5, href: "/children", blurb: "Your children's results, attendance, fees and receipts." },
  { slug: "announcements", label: "Announcements", feature: "messaging", permission: "announcements.view", phase: 5, href: "/announcements", blurb: "School notices to parents, classes and staff, with read and delivery records." },
  { slug: "payroll", label: "Payroll", feature: "hr_payroll", permission: "payroll.manage", phase: 6, href: "/payroll", blurb: "Salary structures, staff pay, monthly payroll, payslips and salary payments." },
  { slug: "expenses", label: "Expenses", feature: "expenses", permission: "expenses.manage", phase: 6, href: "/expenses", blurb: "School expenses with receipts, and income and expenditure." },
  { slug: "payslips", label: "My payslips", feature: "hr_payroll", permission: "payslips.own", phase: 6, href: "/payslips", blurb: "Your own payslips, once the school approves the payroll." },
  { slug: "reports", label: "Reports", feature: "reports", permission: "reports.academic", altPermission: "reports.financial", phase: 8, href: "/reports", blurb: "Academic, financial and administrative reports with filters and export." },
];

export function canUseModule(m: ModuleDef, can: (p: Permission) => boolean) {
  return can(m.permission) || (m.altPermission ? can(m.altPermission) : false);
}

export function moduleBySlug(slug: string) {
  return MODULES.find((m) => m.slug === slug);
}

export function moduleHref(m: ModuleDef) {
  return m.href ?? `/m/${m.slug}`;
}
