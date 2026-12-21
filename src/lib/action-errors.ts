import { pgErrorCode } from "@/lib/db";
import type { FormState } from "@/app/actions/auth";

/**
 * Turns a database refusal into a message for the form. The database enforces
 * the rules (constraints, triggers, Row-Level Security); this only words them.
 */
export function dbRefusal(e: unknown, duplicate = "That already exists."): FormState {
  const code = pgErrorCode(e);
  const err = e as { message?: string; constraint?: string; cause?: { message?: string; constraint?: string } };
  const message = err?.cause?.message ?? err?.message ?? "";
  const constraint = err?.cause?.constraint ?? err?.constraint;
  switch (code) {
    case "23505": return { error: duplicate };
    case "23503": return { error: "That record is in use or no longer exists, so this change is not possible." };
    case "23514":
    case "22023": return { error: constraint ? "Some of the details are not valid. Please check them." : message };
    case "42501": return { error: message && !message.includes("row-level security") ? message : "You are not allowed to make this change." };
    case "P0403": return { error: "Your school's plan does not include this feature." };
    case "P0002": return { error: "That record was not found." };
    default: throw e;
  }
}

export function zodErrors(issues: { path: PropertyKey[]; message: string }[]): FormState {
  return { fieldErrors: Object.fromEntries(issues.map((i) => [String(i.path[0] ?? "form"), i.message])) };
}
