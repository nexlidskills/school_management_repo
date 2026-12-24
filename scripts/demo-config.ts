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
};

/** A demo staff number such as GMS/STF/0003 in the current school's code. */
export const staffNo = (no: string) => no.replace(/^GMS\//, `${demo.code}/`);

/** SQL string literal for a name (single quotes doubled). */
export const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
