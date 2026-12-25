/**
 * Reference data every Termly database needs: the feature switches and the
 * plans that bundle them. Used by the demo seed and by `npm run db:setup` for
 * production. Existing rows are never changed, so prices and plan contents
 * edited later are kept.
 */
import type { Client } from "pg";

export const FEATURES: [string, string, string][] = [
  ["academics", "Academics and students", "Sessions, terms, classes, subjects, admissions and student records"],
  ["attendance", "Attendance", "Daily class registers and staff attendance"],
  ["results", "Results and report cards", "CA and exam scores, approvals and report cards"],
  ["parent_portal", "Parent portal", "Parents see their children's results, attendance and fees"],
  ["finance", "Fees and payments", "Fee setup, invoices, payments, receipts and statements"],
  ["expenses", "Expenses", "Expense records and income and expenditure summaries"],
  ["reports", "Reports", "Academic, financial and administrative reports"],
  ["messaging", "Announcements", "Announcements and notifications to parents and staff"],
  ["hr_payroll", "Staff and payroll", "Staff records, salaries and payroll"],
  // An add-on: in no plan, switched on per school on the platform.
  ["ai_assist", "AI assistant", "Draft report-card comments with AI, for teachers to review"],
];
const ADD_ONS = ["ai_assist"];

export const PLANS: [string, string, string, string[]][] = [
  ["starter", "Starter", "Academics, attendance, results and the parent portal",
    ["academics", "attendance", "results", "parent_portal"]],
  ["standard", "Standard", "Starter plus fees, expenses, reports and announcements",
    ["academics", "attendance", "results", "parent_portal", "finance", "expenses", "reports", "messaging"]],
  ["premium", "Premium", "Everything, including staff and payroll", FEATURES.map((f) => f[0]).filter((k) => !ADD_ONS.includes(k))],
];

/** Adds any missing features and plans. Returns how many were added. */
export async function ensureReferenceData(c: Client) {
  let added = 0;
  for (const [i, [key, name, desc]] of FEATURES.entries()) {
    added += (await c.query("insert into features(key,name,description,sort_order) values ($1,$2,$3,$4) on conflict (key) do nothing", [key, name, desc, i])).rowCount ?? 0;
  }
  for (const [i, [key, name, desc, feats]] of PLANS.entries()) {
    const r = await c.query("insert into plans(key,name,description,sort_order) values ($1,$2,$3,$4) on conflict (key) do nothing returning id", [key, name, desc, i]);
    if (!r.rowCount) continue;
    added++;
    await c.query(
      `insert into plan_features(plan_id, feature_id) select $1, f.id from features f where f.key = any($2::text[])
       on conflict do nothing`, [r.rows[0].id, feats]);
  }
  return added;
}
