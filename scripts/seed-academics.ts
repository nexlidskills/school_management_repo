/**
 * Phase 1 demo data: sessions and terms, classes and arms, subjects, staff,
 * teacher assignments, families, guardians, students and enrolments.
 * Called by seed.ts inside its transaction, as the OWNER role.
 * All people are fictional; contact details use .example domains or 0700 numbers.
 */
import type { Client } from "pg";
import { demo, staffNo, lit, named, person } from "./demo-config";

type Ids = Record<string, number>;

async function ins(c: Client, table: string, row: Record<string, unknown>): Promise<number> {
  const keys = Object.keys(row);
  const r = await c.query(
    `insert into ${table}(${keys.join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")}) returning *`,
    Object.values(row),
  );
  return r.rows[0].id;
}

const SESSIONS = [
  {
    name: "2025/2026", starts: "2025-09-15", ends: "2026-07-24", status: "closed",
    terms: [
      ["2025-09-15", "2025-12-19", "2026-01-12", "closed"],
      ["2026-01-12", "2026-04-10", "2026-04-27", "closed"],
      ["2026-04-27", "2026-07-24", "2026-09-14", "closed"],
    ],
  },
  {
    name: "2026/2027", starts: "2026-09-14", ends: "2027-07-23", status: "active",
    terms: [
      ["2026-09-14", "2026-12-18", "2027-01-11", "active"],
      ["2027-01-11", "2027-04-09", "2027-04-26", "planned"],
      ["2027-04-26", "2027-07-23", "2027-09-13", "planned"],
    ],
  },
] as const;

async function sessions(c: Client, school: number, list: readonly (typeof SESSIONS)[number][]): Promise<Ids> {
  const ids: Ids = {};
  for (const s of list) {
    const sid = await ins(c, "academic_sessions", { school_id: school, name: s.name, starts_on: s.starts, ends_on: s.ends, status: s.status });
    ids[s.name] = sid;
    for (const [i, [a, b, next, st]] of s.terms.entries()) {
      await ins(c, "terms", {
        school_id: school, session_id: sid, ordinal: i + 1, starts_on: a, ends_on: b, next_term_begins_on: next, status: st,
        closed_at: st === "closed" ? b + "T16:00:00+01:00" : null,
      });
    }
  }
  return ids;
}

type ClassDef = { name: string; level: string; arms: string[]; terminal?: boolean };

async function classes(c: Client, school: number, defs: ClassDef[]) {
  const classIds: Ids = {};
  const armIds: Ids = {};
  for (const [i, d] of defs.entries()) {
    classIds[d.name] = await ins(c, "classes", { school_id: school, name: d.name, level: d.level, sort_order: (i + 1) * 10, is_terminal: !!d.terminal });
    for (const a of d.arms) armIds[`${d.name} ${a}`] = await ins(c, "class_arms", { school_id: school, class_id: classIds[d.name], name: a, capacity: 30 });
  }
  for (let i = 0; i < defs.length - 1; i++) {
    if (defs[i].terminal) continue;
    await c.query("update classes set next_class_id = $1 where id = $2", [classIds[defs[i + 1].name], classIds[defs[i].name]]);
  }
  return { classIds, armIds };
}

const SUBJECTS: [string, string][] = [
  ["LLT", "Language and Literacy"], ["NUM", "Numeracy"], ["DISC", "Discovery Science"], ["CART", "Creative Arts"],
  ["ENG", "English Language"], ["MTH", "Mathematics"], ["BST", "Basic Science and Technology"], ["NV", "National Values"],
  ["VR", "Verbal Reasoning"], ["QR", "Quantitative Reasoning"], ["YOR", "Yoruba"], ["CRS", "Christian Religious Studies"],
  ["IRS", "Islamic Religious Studies"], ["BSC", "Basic Science"], ["BTE", "Basic Technology"], ["BUS", "Business Studies"],
  ["CIV", "Civic Education"], ["SOS", "Social Studies"], ["CMP", "Computer Studies"], ["BIO", "Biology"],
  ["CHM", "Chemistry"], ["PHY", "Physics"], ["ECO", "Economics"], ["GOV", "Government"],
  ["LIT", "Literature in English"], ["FMT", "Further Mathematics"], ["QUR", "Qur'an"], ["ARB", "Arabic Language"],
];

// subject codes per level; a trailing * marks an elective
const LEVEL_SUBJECTS: Record<string, string[]> = {
  nursery: ["LLT", "NUM", "DISC", "CART"],
  primary: ["ENG", "MTH", "BST", "NV", "VR", "QR", "YOR", "CRS*", "IRS*"],
  junior_secondary: ["ENG", "MTH", "BSC", "BTE", "BUS", "CIV", "SOS", "CMP", "YOR", "CRS*", "IRS*"],
  senior_secondary: ["ENG", "MTH", "CIV", "BIO", "CHM", "PHY", "ECO", "GOV", "LIT*", "FMT*", "CMP*"],
};

// Islamic school: every pupil takes Islamic Studies; JSS and SS also take Qur'an and Arabic.
const ISLAMIC_LEVEL_SUBJECTS: Record<string, string[]> = {
  nursery: LEVEL_SUBJECTS.nursery,
  primary: ["ENG", "MTH", "BST", "NV", "VR", "QR", "YOR", "IRS"],
  junior_secondary: ["ENG", "MTH", "BSC", "BTE", "BUS", "CIV", "SOS", "CMP", "YOR", "IRS", "QUR", "ARB"],
  senior_secondary: ["ENG", "MTH", "CIV", "BIO", "CHM", "PHY", "ECO", "GOV", "IRS", "QUR", "ARB", "LIT*", "FMT*", "CMP*"],
};
const levelSubjects = () => (demo.profile === "islamic" ? ISLAMIC_LEVEL_SUBJECTS : LEVEL_SUBJECTS);

async function subjects(c: Client, school: number, codes?: string[]): Promise<Ids> {
  const ids: Ids = {};
  const wanted = codes ?? Object.values(levelSubjects()).flat().map((c) => c.replace("*", ""));
  for (const [code, name] of SUBJECTS) {
    if (!wanted.includes(code)) continue;
    ids[code] = await ins(c, "subjects", { school_id: school, code, name });
  }
  return ids;
}

async function classSubjects(c: Client, school: number, sessionIds: number[], defs: ClassDef[], classIds: Ids, subj: Ids) {
  for (const sid of sessionIds) {
    for (const d of defs) {
      for (const raw of levelSubjects()[d.level]) {
        const code = raw.replace("*", "");
        if (!subj[code]) continue;
        await c.query("insert into class_subjects(school_id, session_id, class_id, subject_id, is_core) values ($1,$2,$3,$4,$5)",
          [school, sid, classIds[d.name], subj[code], !raw.endsWith("*")]);
      }
    }
  }
}

type StaffDef = {
  key: string; no: string; title: string; first: string; last: string; gender: "male" | "female"; dept: string; pos: string;
  email?: string; phone?: string; userEmail?: string; type?: string; employed: string; qualification: string;
};

async function staff(c: Client, school: number, list: StaffDef[], users: Map<string, number>) {
  const depts: Ids = {};
  const poss: Ids = {};
  const ids: Ids = {};
  for (const d of list) {
    const [first, last] = person(d.first, d.last);
    const s = d.key === "principal" ? { ...d, ...demo.principal, no: staffNo(d.no) } : { ...d, first, last, no: staffNo(d.no) };
    depts[s.dept] ??= await ins(c, "departments", { school_id: school, name: s.dept });
    poss[s.pos] ??= await ins(c, "positions", { school_id: school, name: s.pos });
    ids[s.key] = await ins(c, "staff", {
      school_id: school, staff_no: s.no, user_id: s.userEmail ? users.get(s.userEmail) ?? null : null, title: s.title,
      first_name: s.first, last_name: s.last, gender: s.gender, email: s.email ?? (s.userEmail ? demo.email(s.userEmail) : null), phone: s.phone ?? null,
      department_id: depts[s.dept], position_id: poss[s.pos], employment_type: s.type ?? "full_time", employed_on: s.employed,
      qualification: s.qualification,
    });
  }
  return ids;
}

type StudentDef = {
  first: string; middle?: string; last: string; gender: "male" | "female"; dob: string; admitted: string; arm: string;
  family: string; status?: "withdrawn" | "graduated"; statusOn?: string; reason?: string;
};

type FamilyDef = {
  name: string; guardian: string; relationship: string; phone: string; email?: string; occupation: string;
  address: string; userEmail?: string;
};

function phone(n: number) {
  return `+234700555${String(n).padStart(4, "0")}`;
}

async function people(
  c: Client, school: number, code: string, families: FamilyDef[], students: StudentDef[], armIds: Ids, prevArm: (arm: string) => string | null,
  sessionIds: Ids, users: Map<string, number>, adminUser: number,
) {
  const famIds: Ids = {};
  const guardianIds: Ids = {};
  for (const f of families) {
    famIds[f.name] = await ins(c, "families", { school_id: school, name: named(f.name), address: f.address });
    guardianIds[f.name] = await ins(c, "guardians", {
      school_id: school, family_id: famIds[f.name], full_name: named(f.guardian), phone: f.phone, email: f.email ? demo.email(f.email) : null,
      occupation: f.occupation, address: f.address, user_id: f.userEmail ? users.get(f.userEmail) ?? null : null,
    });
  }
  const seq: Record<number, number> = {};
  const ids: Ids = {};
  let ec = 0;
  for (const s of students) {
    const year = Number(s.admitted.slice(0, 4));
    seq[year] = (seq[year] ?? 0) + 1;
    const admission = `${code}/${year}/${String(seq[year]).padStart(4, "0")}`;
    const fam = families.find((f) => f.name === s.family)!;
    const [first, last] = person(s.first, s.last);
    const id = await ins(c, "students", {
      school_id: school, admission_no: admission, first_name: first, middle_name: s.middle ?? "", last_name: last,
      gender: s.gender, date_of_birth: s.dob, admitted_on: s.admitted, family_id: famIds[s.family], state_of_origin: "Lagos",
      religion: demo.profile === "islamic" ? "Islam" : "", address: fam.address, status: s.status ?? "active", status_changed_on: s.statusOn ?? null,
    });
    ids[`${s.first} ${s.last}`] = id;
    await c.query(
      "insert into student_guardians(school_id, student_id, guardian_id, relationship, is_primary) values ($1,$2,$3,$4,true)",
      [school, id, guardianIds[s.family], fam.relationship],
    );
    ec++;
    await ins(c, "emergency_contacts", {
      school_id: school, student_id: id, full_name: `${fam.relationship === "father" ? "Mrs." : "Mr."} ${last}`,
      relationship: fam.relationship === "father" ? "Mother" : "Father", phone: phone(5000 + ec), priority: 1,
    });

    // Last session's enrolment (completed) for students admitted before this session.
    const prev = prevArm(s.arm);
    const admittedBeforeNow = s.admitted < "2026-09-01";
    if (sessionIds["2025/2026"] && admittedBeforeNow && (prev || s.status === "graduated")) {
      const arm = s.status === "graduated" ? s.arm : prev!;
      await c.query(
        `insert into enrollments(school_id, student_id, session_id, class_arm_id, starts_on, ends_on, status, created_by)
         values ($1,$2,$3,$4,$5,'2026-07-24','completed',$6)`,
        [school, id, sessionIds["2025/2026"], armIds[arm], s.admitted > "2025-09-15" ? s.admitted : "2025-09-15", adminUser],
      );
    }
    if (s.status === "graduated") {
      await c.query(
        `insert into student_status_history(school_id, student_id, from_status, to_status, effective_on, reason, recorded_by, recorded_by_name)
         values ($1,$2,'active','graduated',$3,'Completed SS 3',$4,${lit(demo.principalName)})`,
        [school, id, s.statusOn, adminUser],
      );
      continue;
    }
    const start = s.admitted > "2026-09-14" ? s.admitted : "2026-09-14";
    if (s.status === "withdrawn") {
      await c.query(
        `insert into enrollments(school_id, student_id, session_id, class_arm_id, starts_on, ends_on, status, note, created_by)
         values ($1,$2,$3,$4,$5,$6,'left',$7,$8)`,
        [school, id, sessionIds["2026/2027"], armIds[s.arm], start, s.statusOn, s.reason, adminUser],
      );
      await c.query(
        `insert into student_status_history(school_id, student_id, from_status, to_status, effective_on, reason, recorded_by, recorded_by_name)
         values ($1,$2,'active','withdrawn',$3,$4,$5,${lit(demo.principalName)})`,
        [school, id, s.statusOn, s.reason, adminUser],
      );
      continue;
    }
    await c.query(
      `insert into enrollments(school_id, student_id, session_id, class_arm_id, starts_on, created_by) values ($1,$2,$3,$4,$5,$6)`,
      [school, id, sessionIds["2026/2027"], armIds[s.arm], start, adminUser],
    );
  }
  for (const [year, n] of Object.entries(seq)) {
    await c.query("insert into number_sequences(school_id, kind, year, last_value) values ($1,'admission',$2,$3)", [school, Number(year), n]);
  }
  return { ids, guardianIds, famIds };
}

const GMS_CLASSES: ClassDef[] = [
  { name: "Nursery 1", level: "nursery", arms: ["A"] },
  { name: "Nursery 2", level: "nursery", arms: ["A"] },
  { name: "Primary 1", level: "primary", arms: ["A"] },
  { name: "Primary 2", level: "primary", arms: ["A"] },
  { name: "Primary 3", level: "primary", arms: ["A"] },
  { name: "Primary 4", level: "primary", arms: ["A"] },
  { name: "Primary 5", level: "primary", arms: ["A"] },
  { name: "Primary 6", level: "primary", arms: ["A"] },
  { name: "JSS 1", level: "junior_secondary", arms: ["A", "B"] },
  { name: "JSS 2", level: "junior_secondary", arms: ["A"] },
  { name: "JSS 3", level: "junior_secondary", arms: ["A"] },
  { name: "SS 1", level: "senior_secondary", arms: ["A"] },
  { name: "SS 2", level: "senior_secondary", arms: ["A"] },
  { name: "SS 3", level: "senior_secondary", arms: ["A"], terminal: true },
];

const GMS_PREV: Record<string, string> = {
  "Nursery 2 A": "Nursery 1 A", "Primary 1 A": "Nursery 2 A", "Primary 2 A": "Primary 1 A", "Primary 3 A": "Primary 2 A",
  "Primary 4 A": "Primary 3 A", "Primary 5 A": "Primary 4 A", "Primary 6 A": "Primary 5 A", "JSS 1 A": "Primary 6 A",
  "JSS 1 B": "Primary 6 A", "JSS 2 A": "JSS 1 A", "JSS 3 A": "JSS 2 A", "SS 1 A": "JSS 3 A", "SS 2 A": "SS 1 A", "SS 3 A": "SS 2 A",
};

const GMS_FAMILIES: FamilyDef[] = [
  { name: "Eze family", guardian: "Mr. Chukwuemeka Eze", relationship: "father", phone: "+2348035550111", email: "eze.family@example.com", occupation: "Engineer", address: "7 Allen Avenue, Ikeja", userEmail: "eze.family@example.com" },
  { name: "Bello family", guardian: "Mrs. Aisha Bello", relationship: "mother", phone: phone(1201), email: "bello.family@example.com", occupation: "Pharmacist", address: "22 Opebi Road, Ikeja", userEmail: "bello.family@example.com" },
  { name: "Adeyemi family", guardian: "Mrs. Funmilayo Adeyemi", relationship: "mother", phone: "+2348055550133", email: "adeyemi.family@example.com", occupation: "Lawyer", address: "5 Oba Akran Avenue, Ikeja", userEmail: "adeyemi.family@example.com" },
  { name: "Okonkwo family", guardian: "Mr. Ifeanyi Okonkwo", relationship: "father", phone: phone(1204), occupation: "Trader", address: "11 Toyin Street, Ikeja" },
  { name: "Balogun family", guardian: "Mrs. Ronke Balogun", relationship: "mother", phone: phone(1205), occupation: "Nurse", address: "3 Awolowo Way, Ikeja" },
  { name: "Ibrahim family", guardian: "Alhaji Sani Ibrahim", relationship: "father", phone: phone(1206), occupation: "Civil servant", address: "18 Kodesoh Street, Ikeja" },
  { name: "Okoro family", guardian: "Mrs. Ada Okoro", relationship: "mother", phone: phone(1207), occupation: "Banker", address: "9 Isaac John Street, GRA Ikeja" },
  { name: "Adewale family", guardian: "Mr. Kunle Adewale", relationship: "father", phone: phone(1208), occupation: "Architect", address: "40 Obafemi Awolowo Way, Ikeja" },
  { name: "Musa family", guardian: "Mrs. Hauwa Musa", relationship: "mother", phone: phone(1209), occupation: "Teacher", address: "2 Simbiat Abiola Way, Ikeja" },
  { name: "Nwachukwu family", guardian: "Dr. Obiora Nwachukwu", relationship: "father", phone: phone(1210), occupation: "Doctor", address: "15 Medical Road, Ikeja" },
  { name: "Ogunleye family", guardian: "Mrs. Bisola Ogunleye", relationship: "mother", phone: phone(1211), occupation: "Caterer", address: "27 Adeniyi Jones Avenue, Ikeja" },
  { name: "Etim family", guardian: "Mr. Bassey Etim", relationship: "father", phone: phone(1212), occupation: "Accountant", address: "6 Alausa Close, Ikeja" },
  { name: "Lawal family", guardian: "Mrs. Kafayat Lawal", relationship: "mother", phone: phone(1213), occupation: "Fashion designer", address: "31 Ogba Road, Ikeja" },
];

const GMS_STUDENTS: StudentDef[] = [
  { first: "Bolu", last: "Balogun", gender: "male", dob: "2022-03-14", admitted: "2025-09-15", arm: "Nursery 1 A", family: "Balogun family" },
  { first: "Amara", last: "Okoro", gender: "female", dob: "2022-06-02", admitted: "2026-09-14", arm: "Nursery 1 A", family: "Okoro family" },
  { first: "Zainab", last: "Bello", gender: "female", dob: "2021-05-19", admitted: "2024-09-16", arm: "Nursery 2 A", family: "Bello family" },
  { first: "Tobi", last: "Adewale", gender: "male", dob: "2021-11-08", admitted: "2025-09-15", arm: "Nursery 2 A", family: "Adewale family" },
  { first: "David", last: "Etim", gender: "male", dob: "2020-02-21", admitted: "2023-09-11", arm: "Primary 1 A", family: "Etim family" },
  { first: "Fatima", last: "Ibrahim", gender: "female", dob: "2020-07-30", admitted: "2023-09-11", arm: "Primary 1 A", family: "Ibrahim family" },
  { first: "Kelechi", last: "Okonkwo", gender: "male", dob: "2019-04-11", admitted: "2022-09-12", arm: "Primary 2 A", family: "Okonkwo family" },
  { first: "Ayomide", last: "Ogunleye", gender: "female", dob: "2019-09-25", admitted: "2022-09-12", arm: "Primary 2 A", family: "Ogunleye family" },
  { first: "Ibrahim", last: "Musa", gender: "male", dob: "2018-01-17", admitted: "2021-09-13", arm: "Primary 3 A", family: "Musa family" },
  { first: "Chiamaka", last: "Nwachukwu", gender: "female", dob: "2018-08-03", admitted: "2021-09-13", arm: "Primary 3 A", family: "Nwachukwu family" },
  { first: "Chidera", last: "Eze", gender: "female", dob: "2017-05-12", admitted: "2020-09-14", arm: "Primary 4 A", family: "Eze family" },
  { first: "Segun", last: "Lawal", gender: "male", dob: "2017-10-29", admitted: "2020-09-14", arm: "Primary 4 A", family: "Lawal family" },
  { first: "Halima", last: "Ibrahim", gender: "female", dob: "2017-02-06", admitted: "2026-09-14", arm: "Primary 4 A", family: "Ibrahim family" },
  { first: "Ebuka", last: "Okoro", gender: "male", dob: "2016-03-18", admitted: "2019-09-16", arm: "Primary 5 A", family: "Okoro family" },
  { first: "Mariam", last: "Balogun", gender: "female", dob: "2016-12-01", admitted: "2019-09-16", arm: "Primary 5 A", family: "Balogun family" },
  { first: "Victor", last: "Etim", gender: "male", dob: "2015-06-22", admitted: "2018-09-17", arm: "Primary 6 A", family: "Etim family" },
  { first: "Precious", last: "Adewale", gender: "female", dob: "2015-09-09", admitted: "2018-09-17", arm: "Primary 6 A", family: "Adewale family" },
  { first: "Obinna", last: "Eze", gender: "male", dob: "2014-08-15", admitted: "2017-09-18", arm: "JSS 1 A", family: "Eze family" },
  { first: "Damilola", last: "Ogunleye", gender: "female", dob: "2014-04-27", admitted: "2017-09-18", arm: "JSS 1 A", family: "Ogunleye family" },
  { first: "Usman", last: "Musa", gender: "male", dob: "2014-11-03", admitted: "2026-09-14", arm: "JSS 1 A", family: "Musa family" },
  { first: "Ngozi", last: "Okonkwo", gender: "female", dob: "2014-01-20", admitted: "2017-09-18", arm: "JSS 1 B", family: "Okonkwo family" },
  { first: "Tunde", last: "Lawal", gender: "male", dob: "2014-07-07", admitted: "2017-09-18", arm: "JSS 1 B", family: "Lawal family" },
  { first: "Ifeoma", last: "Nwachukwu", gender: "female", dob: "2013-03-30", admitted: "2016-09-12", arm: "JSS 2 A", family: "Nwachukwu family" },
  { first: "Sadiq", last: "Ibrahim", gender: "male", dob: "2013-10-14", admitted: "2016-09-12", arm: "JSS 2 A", family: "Ibrahim family" },
  { first: "Yemi", last: "Balogun", gender: "male", dob: "2012-05-05", admitted: "2015-09-14", arm: "JSS 3 A", family: "Balogun family" },
  { first: "Grace", last: "Etim", gender: "female", dob: "2012-12-19", admitted: "2015-09-14", arm: "JSS 3 A", family: "Etim family" },
  { first: "Tolu", last: "Adeyemi", gender: "female", dob: "2011-02-28", admitted: "2014-09-15", arm: "SS 1 A", family: "Adeyemi family" },
  { first: "Emeka", last: "Okoro", gender: "male", dob: "2011-09-16", admitted: "2014-09-15", arm: "SS 1 A", family: "Okoro family" },
  { first: "Aisha", last: "Musa", gender: "female", dob: "2010-06-10", admitted: "2013-09-16", arm: "SS 2 A", family: "Musa family" },
  { first: "Kunle", last: "Adewale", gender: "male", dob: "2010-01-25", admitted: "2013-09-16", arm: "SS 2 A", family: "Adewale family" },
  { first: "Chinedu", last: "Nwachukwu", gender: "male", dob: "2009-04-04", admitted: "2012-09-17", arm: "SS 3 A", family: "Nwachukwu family" },
  { first: "Folasade", last: "Ogunleye", gender: "female", dob: "2009-11-12", admitted: "2012-09-17", arm: "SS 3 A", family: "Ogunleye family" },
  // History: one withdrawn this term, one graduated last session.
  { first: "Samuel", last: "Lawal", gender: "male", dob: "2016-08-08", admitted: "2019-09-16", arm: "Primary 5 A", family: "Lawal family",
    status: "withdrawn", statusOn: "2026-11-06", reason: "Family relocated to Abuja" },
  { first: "Blessing", last: "Okonkwo", gender: "female", dob: "2008-03-03", admitted: "2011-09-12", arm: "SS 3 A", family: "Okonkwo family",
    status: "graduated", statusOn: "2026-07-24" },
];

const GMS_STAFF: StaffDef[] = [
  { key: "principal", no: "GMS/STF/0001", title: "Mrs.", first: "Folake", last: "Adebayo", gender: "female", dept: "Administration", pos: "Principal", userEmail: "principal@greenfield.example", employed: "2012-09-01", qualification: "M.Ed. Educational Management" },
  { key: "bursar", no: "GMS/STF/0002", title: "Mr.", first: "Ibrahim", last: "Musa", gender: "male", dept: "Accounts", pos: "Bursar", userEmail: "bursar@greenfield.example", employed: "2015-01-05", qualification: "B.Sc. Accounting, ACA" },
  { key: "ngozi", no: "GMS/STF/0003", title: "Mrs.", first: "Ngozi", last: "Okafor", gender: "female", dept: "Arts and Humanities", pos: "Class teacher", userEmail: "ngozi.okafor@greenfield.example", employed: "2016-09-12", qualification: "B.A. (Ed.) English" },
  { key: "tunde", no: "GMS/STF/0004", title: "Mr.", first: "Tunde", last: "Bakare", gender: "male", dept: "Sciences", pos: "Subject teacher", userEmail: "tunde.bakare@greenfield.example", employed: "2018-09-10", qualification: "B.Sc. (Ed.) Mathematics" },
  { key: "grace", no: "GMS/STF/0005", title: "Miss", first: "Grace", last: "Danjuma", gender: "female", dept: "Nursery", pos: "Class teacher", phone: phone(1301), employed: "2019-09-16", qualification: "NCE Early Childhood Education" },
  { key: "yusuf", no: "GMS/STF/0006", title: "Mr.", first: "Yusuf", last: "Lawal", gender: "male", dept: "Primary", pos: "Class teacher", phone: phone(1302), employed: "2017-09-11", qualification: "B.Ed. Primary Education" },
  { key: "kemi", no: "GMS/STF/0007", title: "Mrs.", first: "Kemi", last: "Olatunji", gender: "female", dept: "Sciences", pos: "Head of department", phone: phone(1303), employed: "2014-09-15", qualification: "M.Sc. Biology" },
  { key: "emeka", no: "GMS/STF/0008", title: "Mr.", first: "Emeka", last: "Nwosu", gender: "male", dept: "Administration", pos: "Security officer", phone: phone(1304), type: "contract", employed: "2021-03-01", qualification: "SSCE" },
];

// Islamic school: two Islamic Studies teachers (Arabic and Qur'an; Islamic Religious Studies).
const ISLAMIC_STAFF: StaffDef[] = [
  { key: "ustaz", no: "GMS/STF/0009", title: "Mr.", first: "Abdulwahab", last: "Adigun", gender: "male", dept: "Islamic Studies", pos: "Subject teacher", phone: phone(1305), employed: "2016-09-12", qualification: "B.A. Arabic and Islamic Studies" },
  { key: "ustazah", no: "GMS/STF/0010", title: "Mrs.", first: "Maryam", last: "Abdulkareem", gender: "female", dept: "Islamic Studies", pos: "Subject teacher", phone: phone(1306), employed: "2019-09-16", qualification: "B.A. (Ed.) Islamic Studies" },
];

export async function seedAcademics(c: Client, schoolIds: { GMS: number; CVA?: number }, users: Map<string, number>) {
  const gmsAdmin = users.get("principal@greenfield.example")!;

  // ---- Greenfield Model Schools -------------------------------------------
  const gs = await sessions(c, schoolIds.GMS, SESSIONS);
  const { classIds, armIds } = await classes(c, schoolIds.GMS, GMS_CLASSES);
  const subj = await subjects(c, schoolIds.GMS);
  await classSubjects(c, schoolIds.GMS, Object.values(gs), GMS_CLASSES, classIds, subj);
  const islamic = demo.profile === "islamic";
  const staffList = islamic ? [...GMS_STAFF, ...ISLAMIC_STAFF] : GMS_STAFF;
  const st = await staff(c, schoolIds.GMS, staffList, users);
  await c.query("insert into number_sequences(school_id, kind, year, last_value) values ($1,'staff',0,$2)", [schoolIds.GMS, staffList.length]);

  const cur = gs["2026/2027"];
  const classTeachers: [string, string][] = [
    ["Nursery 1 A", "grace"], ["Nursery 2 A", "grace"], ["Primary 1 A", "yusuf"], ["Primary 2 A", "yusuf"],
    ["Primary 3 A", "yusuf"], ["Primary 4 A", "tunde"], ["Primary 5 A", "yusuf"], ["Primary 6 A", "yusuf"],
    ["JSS 1 A", "ngozi"], ["JSS 1 B", "kemi"], ["JSS 2 A", "kemi"], ["SS 1 A", "kemi"],
  ];
  for (const [arm, who] of classTeachers)
    await c.query("insert into class_teacher_assignments(school_id, session_id, class_arm_id, staff_id) values ($1,$2,$3,$4)",
      [schoolIds.GMS, cur, armIds[arm], st[who]]);
  const subjectTeachers: [string, string, string][] = [
    ["JSS 1 A", "ENG", "ngozi"], ["JSS 1 B", "ENG", "ngozi"], ["SS 1 A", "ENG", "ngozi"], ["SS 1 A", "LIT", "ngozi"],
    ["JSS 1 A", "MTH", "tunde"], ["JSS 1 B", "MTH", "tunde"], ["SS 1 A", "MTH", "tunde"], ["SS 1 A", "FMT", "tunde"],
    ["JSS 1 A", "BSC", "kemi"], ["JSS 1 B", "BSC", "kemi"], ["SS 1 A", "BIO", "kemi"], ["SS 2 A", "BIO", "kemi"], ["SS 3 A", "BIO", "kemi"],
  ];
  if (islamic)
    for (const arm of ["JSS 1 A", "JSS 1 B", "JSS 2 A", "JSS 3 A", "SS 1 A", "SS 2 A", "SS 3 A"])
      subjectTeachers.push([arm, "ARB", "ustaz"], [arm, "QUR", "ustaz"], [arm, "IRS", "ustazah"]);
  for (const [arm, code, who] of subjectTeachers)
    await c.query("insert into subject_teacher_assignments(school_id, session_id, class_arm_id, subject_id, staff_id) values ($1,$2,$3,$4,$5)",
      [schoolIds.GMS, cur, armIds[arm], subj[code], st[who]]);

  const gp = await people(c, schoolIds.GMS, demo.code, GMS_FAMILIES, GMS_STUDENTS, armIds, (a) => GMS_PREV[a] ?? null, gs, users, gmsAdmin);
  await ins(c, "previous_schools", {
    school_id: schoolIds.GMS, student_id: gp.ids["Halima Ibrahim"], school_name: "Kaduna Capital School", last_class: "Primary 3",
    left_on: "2026-07-17", reason: "Family moved to Lagos",
  });
  await ins(c, "previous_schools", {
    school_id: schoolIds.GMS, student_id: gp.ids["Usman Musa"], school_name: "Bright Stars Primary School, Ikeja", last_class: "Primary 6",
    left_on: "2026-07-17", reason: "Completed primary school",
  });

  // ---- Crestview Academy ----------------------------------------------------
  if (!schoolIds.CVA) return;
  const cvaAdmin = users.get("head@crestview.example")!;
  const cs = await sessions(c, schoolIds.CVA, [SESSIONS[1]]);
  const cvClasses: ClassDef[] = [1, 2, 3, 4, 5, 6].map((n) => ({ name: `Primary ${n}`, level: "primary", arms: ["A"], terminal: n === 6 }));
  const cv = await classes(c, schoolIds.CVA, cvClasses);
  const cvSubj = await subjects(c, schoolIds.CVA, ["ENG", "MTH", "BST", "NV", "CRS", "IRS"]);
  await classSubjects(c, schoolIds.CVA, Object.values(cs), cvClasses, cv.classIds, cvSubj);
  const cst = await staff(c, schoolIds.CVA, [
    { key: "head", no: "CVA/STF/0001", title: "Dr.", first: "Samuel", last: "Okon", gender: "male", dept: "Administration", pos: "Principal", userEmail: "head@crestview.example", employed: "2010-09-06", qualification: "Ph.D. Education" },
    { key: "halima", no: "CVA/STF/0002", title: "Miss", first: "Halima", last: "Garba", gender: "female", dept: "Primary", pos: "Class teacher", userEmail: "halima.garba@crestview.example", employed: "2020-09-14", qualification: "B.Ed. Primary Education" },
  ], users);
  await c.query("insert into number_sequences(school_id, kind, year, last_value) values ($1,'staff',0,2)", [schoolIds.CVA]);
  await c.query("insert into class_teacher_assignments(school_id, session_id, class_arm_id, staff_id) values ($1,$2,$3,$4)",
    [schoolIds.CVA, cs["2026/2027"], cv.armIds["Primary 5 A"], cst.halima]);
  await people(c, schoolIds.CVA, "CVA", [
    { name: "Adeyemi family", guardian: "Mrs. Funmilayo Adeyemi", relationship: "mother", phone: "+2348055550133", email: "adeyemi.family@example.com", occupation: "Lawyer", address: "12 Gwarinpa Estate, Abuja", userEmail: "adeyemi.family@example.com" },
    { name: "Garba family", guardian: "Mr. Musa Garba", relationship: "father", phone: phone(1401), occupation: "Engineer", address: "4 Third Avenue, Gwarinpa" },
    { name: "Udo family", guardian: "Mrs. Imaobong Udo", relationship: "mother", phone: phone(1402), occupation: "Civil servant", address: "19 Sixth Avenue, Gwarinpa" },
  ], [
    { first: "Kemi", last: "Adeyemi", gender: "female", dob: "2016-04-09", admitted: "2022-09-12", arm: "Primary 5 A", family: "Adeyemi family" },
    { first: "Abubakar", last: "Garba", gender: "male", dob: "2016-07-21", admitted: "2022-09-12", arm: "Primary 5 A", family: "Garba family" },
    { first: "Edidiong", last: "Udo", gender: "female", dob: "2018-02-14", admitted: "2024-09-16", arm: "Primary 3 A", family: "Udo family" },
  ], cv.armIds, () => null, cs, users, cvaAdmin);
}
