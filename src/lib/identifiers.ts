/**
 * Normalises a phone number to E.164. Nigerian local numbers such as
 * 0803 555 0111 become +2348035550111. Returns null if it is not a phone number.
 */
export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!hasPlus && /^0\d{10}$/.test(digits)) return "+234" + digits.slice(1);
  if (/^234\d{10}$/.test(digits)) return "+" + digits;
  if (hasPlus && /^\d{8,15}$/.test(digits)) return "+" + digits;
  return null;
}

export function normalizeEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

/** A sign-in identifier is an email address or a phone number. */
export function normalizeIdentifier(raw: string): string | null {
  return raw.includes("@") ? normalizeEmail(raw) : normalizePhone(raw);
}

export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  if (e164.startsWith("+234") && e164.length === 14) {
    const local = "0" + e164.slice(4);
    return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
  }
  return e164;
}
