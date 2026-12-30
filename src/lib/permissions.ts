/**
 * Role-based permissions. Every server action and page checks these on the
 * server; the database adds its own checks (Row-Level Security and triggers).
 * Hiding a button is never the only protection.
 */
export type SchoolRole = "school_admin" | "bursar" | "teacher" | "parent";

export const ROLE_LABELS: Record<SchoolRole, string> = {
  school_admin: "School administrator",
  bursar: "Bursar / accountant",
  teacher: "Teacher",
  parent: "Parent / guardian",
};

export type Permission =
  | "dashboard.view"
  | "school.edit"
  | "users.view"
  | "users.manage"
  | "audit.view"
  | "students.view"
  | "students.manage"
  | "students.submit"
  | "academics.manage"
  | "promotion.manage"
  | "promotion.view"
  | "attendance.record"
  | "attendance.view"
  | "scores.enter"
  | "results.review"
  | "results.approve"
  | "finance.view"
  | "finance.manage"
  | "finance.approve"
  | "finance.remind"
  | "payments.reverse.request"
  | "payments.reverse.approve"
  | "expenses.manage"
  | "expenses.void"
  | "payroll.manage"
  | "payroll.approve"
  | "payslips.own"
  | "staff.manage"
  | "announcements.view"
  | "announcements.publish"
  | "announcements.class"
  | "reports.academic"
  | "reports.financial"
  | "reports.admin"
  | "children.view";

const ALL_SCHOOL: Permission[] = [
  "dashboard.view", "school.edit", "users.view", "users.manage", "audit.view",
  "students.view", "students.manage", "academics.manage", "promotion.manage", "promotion.view", "attendance.record", "attendance.view",
  "scores.enter", "results.review", "results.approve", "finance.view", "finance.manage", "finance.approve", "finance.remind",
  "payments.reverse.request", "payments.reverse.approve", "expenses.manage", "expenses.void",
  "payroll.manage", "payroll.approve", "payslips.own", "staff.manage", "announcements.view", "announcements.publish",
  "reports.academic", "reports.financial", "reports.admin",
];

export const ROLE_PERMISSIONS: Record<SchoolRole, Permission[]> = {
  school_admin: ALL_SCHOOL,
  bursar: [
    "dashboard.view", "students.view", "students.manage", "finance.view", "finance.manage", "finance.remind",
    "payments.reverse.request", "expenses.manage", "reports.financial", "announcements.view",
    "payroll.manage", "payslips.own",
  ],
  teacher: ["dashboard.view", "students.view", "students.submit", "attendance.record", "attendance.view", "scores.enter", "results.review", "reports.academic",
    "announcements.view", "announcements.class", "payslips.own", "promotion.view"],
  parent: ["dashboard.view", "children.view", "announcements.view"],
};

export function roleCan(role: SchoolRole | null | undefined, p: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role].includes(p);
}
