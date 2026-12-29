/**
 * Names the demo data uses for the demo school. The local demo (npm run db:seed)
 * keeps these defaults; npm run db:demo-school replaces them with the real
 * school's short code and principal before loading demo data into it.
 */
export const demo = {
  code: "GMS",
  principalName: "Mrs. Folake Adebayo",
  principal: { title: "Mrs.", first: "Folake", last: "Adebayo", gender: "female" as "male" | "female" | null },
  /** Maps a demo email address to the address used for logins and contact details. */
  email: (e: string) => e,
  /** "standard", or "islamic" for a Muslim school (see demo-islamic.ts). */
  profile: "standard" as "standard" | "islamic",
  /** Standard demo name -> the name used in this profile. */
  alias: {} as Record<string, string>,
};

/** A demo name (a family, an adult with their title, or a login's local part) under the current profile. */
export const named = (s: string) => demo.alias[s] ?? s;

/** A demo pupil's or staff member's first and last name under the current profile. */
export function person(first: string, last: string): [string, string] {
  const n = named(`${first} ${last}`);
  const i = n.indexOf(" ");
  return [n.slice(0, i), n.slice(i + 1)];
}

/** A demo staff number such as GMS/STF/0003 in the current school's code. */
export const staffNo = (no: string) => no.replace(/^GMS\//, `${demo.code}/`);

/** SQL string literal for a name (single quotes doubled). */
export const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
