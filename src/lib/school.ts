/** Labels and small helpers shared by the academic and student screens. */

export const LEVELS = ["nursery", "primary", "junior_secondary", "senior_secondary"] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_LABELS: Record<Level, string> = {
  nursery: "Nursery",
  primary: "Primary",
  junior_secondary: "Junior secondary (JSS)",
  senior_secondary: "Senior secondary (SSS)",
};

export const RELATIONSHIPS = ["father", "mother", "guardian", "grandparent", "uncle", "aunt", "sibling", "other"] as const;

export const STUDENT_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  transferred: "Transferred out",
  withdrawn: "Withdrawn",
  graduated: "Graduated",
};

export const ENROLLMENT_STATUS_LABELS: Record<string, string> = {
  active: "Current",
  moved: "Moved to another arm",
  completed: "Completed session",
  left: "Left school",
};

export const STAFF_STATUS_LABELS: Record<string, string> = { active: "Active", on_leave: "On leave", exited: "Left" };

export const EMPLOYMENT_TYPES: Record<string, string> = {
  full_time: "Full time",
  part_time: "Part time",
  contract: "Contract",
  volunteer: "Volunteer",
};

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export const GENOTYPES = ["AA", "AS", "AC", "SS", "SC", "CC"] as const;

export function cap(s: string) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export function studentName(s: { first_name: string; middle_name?: string | null; last_name: string }) {
  return [s.first_name, s.middle_name, s.last_name].filter(Boolean).join(" ");
}

export function staffName(s: { title?: string | null; first_name: string; last_name: string }) {
  return [s.title, s.first_name, s.last_name].filter(Boolean).join(" ");
}

/** Age in whole years on a given date (both YYYY-MM-DD). */
export function ageOn(dob: string, on: string): number {
  const [y1, m1, d1] = dob.split("-").map(Number);
  const [y2, m2, d2] = on.split("-").map(Number);
  return y2 - y1 - (m2 < m1 || (m2 === m1 && d2 < d1) ? 1 : 0);
}

/** Today's date in Lagos as YYYY-MM-DD. */
export function todayLagos(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
}
