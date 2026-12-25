/**
 * Reading old student lists (Excel, CSV, or rows read from a photo by the AI)
 * into rows a person checks and corrects before anything is saved.
 * Pure functions: no database, no AI.
 */

export type Gender = "" | "male" | "female";

export type ImportRow = {
  key: string;
  surname: string;
  first_name: string;
  middle_name: string;
  gender: Gender;
  /** The gender was suggested from the first name, not read from the list. */
  gender_guessed: boolean;
  /** YYYY-MM-DD, or "" when not known. */
  date_of_birth: string;
  arm_id: number | null;
  /** The class as written in the list, for the person checking. */
  class_text: string;
  admission_no: string;
  parent_name: string;
  parent_phone: string;
  parent_email: string;
  /** Things the person should check on this row. */
  notes: string[];
};

export type ArmOption = { id: number; label: string; class_name: string; arm: string };
export type NameOrder = "surname_first" | "first_name_first";

export const MAX_IMPORT_ROWS = 400;

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------
/** "ADEBAYO" → "Adebayo", "o'neil-OKE" → "O'Neil-Oke". Mixed-case names are left as written. */
export function properCase(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (!t) return "";
  // Each part written all in capitals or all in small letters is tidied; "McDonald" is left as written.
  return t.split(/([\s'’-])/).map((w) => (w === w.toUpperCase() || w === w.toLowerCase()
    ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w)).join("");
}

/** Splits a full name. A comma or a single CAPITALISED word marks the surname; otherwise the school's usual order applies. */
export function splitFullName(full: string, order: NameOrder): { surname: string; first_name: string; middle_name: string; sure: boolean } {
  const text = full.replace(/\s+/g, " ").replace(/^[\d.)\s-]+/, "").trim();
  if (text.includes(",")) {
    const [sur, rest] = [text.slice(0, text.indexOf(",")), text.slice(text.indexOf(",") + 1)];
    const r = rest.trim().split(" ").filter(Boolean);
    return { surname: properCase(sur), first_name: properCase(r[0] ?? ""), middle_name: properCase(r.slice(1).join(" ")), sure: true };
  }
  const parts = text.split(" ").filter(Boolean);
  if (parts.length === 1) return { surname: "", first_name: properCase(parts[0]), middle_name: "", sure: false };
  const caps = parts.filter((p) => p.length > 1 && /\p{L}/u.test(p) && p === p.toUpperCase());
  if (caps.length === 1 && parts.length > 1 && caps.length < parts.length) {
    const rest = parts.filter((p) => p !== caps[0]);
    return { surname: properCase(caps[0]), first_name: properCase(rest[0]), middle_name: properCase(rest.slice(1).join(" ")), sure: true };
  }
  if (order === "surname_first")
    return { surname: properCase(parts[0]), first_name: properCase(parts[1]), middle_name: properCase(parts.slice(2).join(" ")), sure: false };
  return { surname: properCase(parts[parts.length - 1]), first_name: properCase(parts[0]), middle_name: properCase(parts.slice(1, -1).join(" ")), sure: false };
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------
export function parseGender(v: unknown): Gender {
  const t = String(v ?? "").trim().toLowerCase();
  if (["m", "male", "boy", "b", "man"].includes(t)) return "male";
  if (["f", "female", "girl", "g", "woman"].includes(t)) return "female";
  return "";
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function iso(y: number, m: number, d: number): string | null {
  if (!(y > 1900 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

function fullYear(y: number): number {
  if (y >= 100) return y;
  const now = new Date().getUTCFullYear() % 100;
  return y <= now ? 2000 + y : 1900 + y;
}

/** Reads a date written the Nigerian way (day first), an ISO date, an Excel date or serial number. "" when it cannot. */
export function parseDate(v: unknown): string {
  if (v instanceof Date && !isNaN(v.getTime())) return iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate()) ?? "";
  if (typeof v === "number") {
    if (v > 7000 && v < 80000) { // Excel serial day
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
      return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) ?? "";
    }
    return "";
  }
  const t = String(v ?? "").trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/,/g, " ").replace(/\s+/g, " ");
  if (!t) return "";
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]) ?? "";
  m = t.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})$/);
  if (m) return iso(fullYear(+m[3]), +m[2], +m[1]) ?? "";
  m = t.match(/^(\d{1,2})[-/. ]([a-z]{3,})\.?[-/. ](\d{2,4})$/);
  if (m && MONTHS.indexOf(m[2].slice(0, 3)) >= 0) return iso(fullYear(+m[3]), MONTHS.indexOf(m[2].slice(0, 3)) + 1, +m[1]) ?? "";
  m = t.match(/^([a-z]{3,})\.? (\d{1,2}) (\d{4})$/);
  if (m && MONTHS.indexOf(m[1].slice(0, 3)) >= 0) return iso(+m[3], MONTHS.indexOf(m[1].slice(0, 3)) + 1, +m[2]) ?? "";
  return "";
}

/** A phone number as a person would type it; Excel often drops the leading 0 (8031234567). */
export function cleanPhone(v: unknown): string {
  let t = typeof v === "number" ? String(Math.round(v)) : String(v ?? "").trim();
  t = t.split(/[/,;]| or /i)[0].trim();
  if (/^[789]\d{9}$/.test(t.replace(/\D/g, "")) && !t.startsWith("+")) t = "0" + t.replace(/\D/g, "");
  return t;
}

function text(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return parseDate(v);
  return String(v).replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Classes
// ---------------------------------------------------------------------------
function classKey(s: string): string {
  return s.toLowerCase()
    .replace(/kindergarten|k\.?g\.?/g, "k")
    .replace(/nursery|nurs|nur(?![a-z])/g, "n")
    .replace(/primary|pry|pri(?![a-z])|basic|grade|class/g, "p")
    .replace(/junior secondary|j\.?s\.?s\.?|js(?![a-z])/g, "j")
    .replace(/senior secondary|s\.?s\.?s\.?|ss(?![a-z])/g, "s")
    .replace(/[^a-z0-9]/g, "");
}

/** Finds the class arm a written class means ("Pry 1A", "Primary 1 A", "P1A", "JSS1 B"). */
export function matchArm(written: string, arms: ArmOption[]): ArmOption | null {
  const k = classKey(written);
  if (!k) return null;
  const exact = arms.find((a) => classKey(a.label) === k);
  if (exact) return exact;
  // A class with a single arm, written without the arm.
  const byClass = arms.filter((a) => classKey(a.class_name) === k);
  return byClass.length === 1 ? byClass[0] : null;
}

// ---------------------------------------------------------------------------
// Spreadsheet columns
// ---------------------------------------------------------------------------
type Field = "full_name" | "surname" | "first_name" | "middle_name" | "gender" | "date_of_birth" | "class" | "admission_no"
  | "parent_name" | "parent_phone" | "parent_email";

const HEADERS: Record<Field, string[]> = {
  full_name: ["name", "names", "fullname", "studentname", "studentsname", "pupilname", "pupilsname", "nameofstudent", "nameofpupil",
    "nameofstudents", "nameofpupils", "studentfullname", "student", "pupil", "fullnames"],
  surname: ["surname", "lastname", "familyname", "studentsurname"],
  first_name: ["firstname", "givenname", "forename", "christianname"],
  middle_name: ["middlename", "othername", "othernames", "middlenames"],
  gender: ["gender", "sex", "mf"],
  date_of_birth: ["dateofbirth", "dob", "birthdate", "birthday", "dateofbirthddmmyyyy", "dobddmmyyyy"],
  class: ["class", "classarm", "arm", "form", "classname", "currentclass", "presentclass"],
  admission_no: ["admissionno", "admissionnumber", "admno", "admissionnum", "regno", "registrationno", "registrationnumber", "studentid",
    "studentno", "admnumber", "admission"],
  parent_name: ["parent", "parentname", "guardian", "guardianname", "parentguardian", "parentguardianname", "nameofparent",
    "nameofparentguardian", "father", "fathersname", "mother", "mothersname", "parentsname"],
  parent_phone: ["phone", "phoneno", "phonenumber", "parentphone", "parentsphone", "guardianphone", "telephone", "tel", "mobile",
    "gsm", "gsmno", "contact", "contactno", "parentphonenumber", "parentguardianphone", "parentsphoneno", "phonenos"],
  parent_email: ["email", "emailaddress", "parentemail", "guardianemail", "parentsemail"],
};

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z]/g, "");

function fieldFor(header: unknown): Field | null {
  const h = norm(header);
  if (!h) return null;
  for (const [f, names] of Object.entries(HEADERS) as [Field, string[]][]) if (names.includes(h)) return f;
  return null;
}

export type ColumnMap = Partial<Record<Field, number>>;

/** Finds the header row (within the first 10 rows) and which column holds what. Null when there is no usable name column. */
export function findColumns(table: unknown[][]): { headerRow: number; columns: ColumnMap } | null {
  let best: { headerRow: number; columns: ColumnMap; score: number } | null = null;
  for (let r = 0; r < Math.min(10, table.length); r++) {
    const columns: ColumnMap = {};
    (table[r] ?? []).forEach((cell, c) => {
      const f = fieldFor(cell);
      if (f && columns[f] === undefined) columns[f] = c;
    });
    const hasName = columns.full_name !== undefined || (columns.surname !== undefined && columns.first_name !== undefined);
    const score = Object.keys(columns).length;
    if (hasName && (!best || score > best.score)) best = { headerRow: r, columns, score };
  }
  return best ? { headerRow: best.headerRow, columns: best.columns } : null;
}

let counter = 0;
export const newKey = () => `r${Date.now().toString(36)}${(counter++).toString(36)}`;

export function emptyRow(armId: number | null): ImportRow {
  return {
    key: newKey(), surname: "", first_name: "", middle_name: "", gender: "", gender_guessed: false, date_of_birth: "",
    arm_id: armId, class_text: "", admission_no: "", parent_name: "", parent_phone: "", parent_email: "", notes: [],
  };
}

/** Turns one sheet into rows to check. `sheetClass` is a class named by the sheet's tab (e.g. a tab called "Pry 1A"). */
export function sheetToRows(table: unknown[][], opts: { arms: ArmOption[]; defaultArmId: number | null; order: NameOrder; sheetName?: string }):
  { rows: ImportRow[]; found: boolean } {
  const found = findColumns(table);
  if (!found) return { rows: [], found: false };
  const { headerRow, columns: col } = found;
  const sheetArm = opts.sheetName ? matchArm(opts.sheetName, opts.arms) : null;
  const out: ImportRow[] = [];
  for (const raw of table.slice(headerRow + 1)) {
    const get = (f: Field) => (col[f] === undefined ? undefined : raw[col[f]!]);
    const row = emptyRow(sheetArm?.id ?? opts.defaultArmId);
    if (col.surname !== undefined && col.first_name !== undefined) {
      row.surname = properCase(text(get("surname")));
      row.first_name = properCase(text(get("first_name")));
      row.middle_name = properCase(text(get("middle_name")));
    } else {
      const full = text(get("full_name"));
      if (!full) continue;
      const n = splitFullName(full, opts.order);
      row.surname = n.surname; row.first_name = n.first_name;
      row.middle_name = n.middle_name || properCase(text(get("middle_name")));
      if (!n.sure) row.notes.push(`Check which is the surname in "${full}".`);
    }
    if (!row.surname && !row.first_name) continue;
    if (/^(total|sub ?total|boys|girls|grand total)$/i.test(`${row.surname} ${row.first_name}`.trim())) continue;
    row.gender = parseGender(get("gender"));
    const dobRaw = get("date_of_birth");
    row.date_of_birth = parseDate(dobRaw);
    if (text(dobRaw) && !row.date_of_birth) row.notes.push(`Date of birth "${text(dobRaw)}" could not be read.`);
    const cls = text(get("class"));
    if (cls) {
      row.class_text = cls;
      const a = matchArm(cls, opts.arms);
      if (a) row.arm_id = a.id;
      else row.notes.push(`Class "${cls}" is not one of the school's classes.`);
    }
    row.admission_no = text(get("admission_no")).slice(0, 30);
    row.parent_name = properCase(text(get("parent_name")));
    row.parent_phone = cleanPhone(get("parent_phone"));
    row.parent_email = text(get("parent_email")).toLowerCase();
    out.push(row);
  }
  return { rows: out, found: true };
}

/** Rows read by the AI, in the same shape. */
export type AiStudent = {
  surname: string; first_name: string; middle_name: string; gender: string; gender_from: string; date_of_birth: string;
  class: string; admission_no: string; parent_name: string; parent_phone: string; unclear: boolean; note: string;
};

export function aiToRows(list: AiStudent[], opts: { arms: ArmOption[]; defaultArmId: number | null }): ImportRow[] {
  return list.filter((s) => (s.surname || s.first_name).trim()).map((s) => {
    const row = emptyRow(opts.defaultArmId);
    row.surname = properCase(s.surname);
    row.first_name = properCase(s.first_name);
    row.middle_name = properCase(s.middle_name);
    row.gender = parseGender(s.gender);
    row.gender_guessed = row.gender !== "" && s.gender_from !== "list";
    row.date_of_birth = parseDate(s.date_of_birth);
    if (s.date_of_birth.trim() && !row.date_of_birth) row.notes.push(`Date of birth "${s.date_of_birth}" could not be read.`);
    if (s.class.trim()) {
      row.class_text = s.class.trim();
      const a = matchArm(s.class, opts.arms);
      if (a) row.arm_id = a.id;
      else row.notes.push(`Class "${s.class.trim()}" is not one of the school's classes.`);
    }
    row.admission_no = s.admission_no.trim().slice(0, 30);
    row.parent_name = properCase(s.parent_name);
    row.parent_phone = cleanPhone(s.parent_phone);
    if (s.unclear) row.notes.push(s.note.trim() ? `Hard to read: ${s.note.trim()}` : "Hard to read on the photo: check this row against the paper.");
    else if (s.note.trim()) row.notes.push(s.note.trim());
    return row;
  });
}

/** A plain-text copy of a sheet for the AI when its columns are not recognised (first rows only). */
export function sheetAsText(table: unknown[][], maxRows = MAX_IMPORT_ROWS + 10): string {
  return table.slice(0, maxRows).map((r) => r.map((c) => text(c).replace(/\|/g, "/")).join(" | ")).filter((l) => l.replace(/[|\s]/g, "")).join("\n");
}
