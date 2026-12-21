import { z } from "zod";

/**
 * Record ids are auto-numbered integers (Greenfield Model Schools is school 1).
 * Form fields and URL segments arrive as text; these parse them strictly.
 */
export const zId = (message = "Invalid id") =>
  z.coerce.number({ message }).int(message).positive(message).max(Number.MAX_SAFE_INTEGER, message);

/** "42" → 42; anything else (including "042", "4.2", "-1", "abc") → null. */
export function parseId(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  if (typeof raw !== "string" || !/^[1-9][0-9]{0,15}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}
