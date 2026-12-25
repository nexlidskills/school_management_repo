import { afterAll, describe, expect, it } from "vitest";
import { asApp, attempt, lookup } from "./helpers";
import { TEST_URL } from "./env";

process.env.DATABASE_URL = TEST_URL;
const { pool } = await import("@/lib/db");
const { parseCsv } = await import("@/lib/csv");
const {
  aiToRows, cleanPhone, findColumns, matchArm, parseDate, parseGender, properCase, sheetToRows, splitFullName,
} = await import("@/lib/import/students");
afterAll(async () => { await pool.end(); });

const ARMS = [
  { id: 1, label: "Nursery 2 A", class_name: "Nursery 2", arm: "A" },
  { id: 2, label: "Primary 1 A", class_name: "Primary 1", arm: "A" },
  { id: 3, label: "Primary 1 B", class_name: "Primary 1", arm: "B" },
  { id: 4, label: "Primary 5 A", class_name: "Primary 5", arm: "A" },
  { id: 5, label: "JSS 1 B", class_name: "JSS 1", arm: "B" },
  { id: 6, label: "KG 1 A", class_name: "KG 1", arm: "A" },
];

describe("phase 10b: reading old student lists", () => {
  it("reads names the way Nigerian registers write them", () => {
    expect(properCase("ADEBAYO")).toBe("Adebayo");
    expect(properCase("oke-OSANYINTOLU")).toBe("Oke-Osanyintolu");
    expect(properCase("O'NEIL")).toBe("O'Neil");
    expect(properCase("McDonald")).toBe("McDonald");
    expect(splitFullName("ADEBAYO, Tolu Grace", "first_name_first")).toMatchObject({ surname: "Adebayo", first_name: "Tolu", middle_name: "Grace", sure: true });
    expect(splitFullName("Tolu OKAFOR Grace", "surname_first")).toMatchObject({ surname: "Okafor", first_name: "Tolu", middle_name: "Grace", sure: true });
    expect(splitFullName("bello aisha", "surname_first")).toMatchObject({ surname: "Bello", first_name: "Aisha", sure: false });
    expect(splitFullName("Aisha Zainab Bello", "first_name_first")).toMatchObject({ surname: "Bello", first_name: "Aisha", middle_name: "Zainab" });
    expect(splitFullName("3. EZE Chidera", "surname_first")).toMatchObject({ surname: "Eze", first_name: "Chidera" });
  });

  it("reads day-first dates, Excel dates, genders and phone numbers", () => {
    expect(parseDate("03/04/2016")).toBe("2016-04-03");
    expect(parseDate("3-4-16")).toBe("2016-04-03");
    expect(parseDate("12th March, 2015")).toBe("2015-03-12");
    expect(parseDate("12-Mar-2015")).toBe("2015-03-12");
    expect(parseDate("2015-03-12")).toBe("2015-03-12");
    expect(parseDate("31/02/2015")).toBe("");
    expect(parseDate(new Date(Date.UTC(2016, 0, 9)))).toBe("2016-01-09");
    expect(parseDate(42378)).toBe("2016-01-09");
    expect(parseDate("unknown")).toBe("");
    expect(parseGender("M")).toBe("male");
    expect(parseGender("Girl")).toBe("female");
    expect(parseGender("?")).toBe("");
    expect(cleanPhone(8035550111)).toBe("08035550111");
    expect(cleanPhone("0803 555 0111 / 0805 000 1111")).toBe("0803 555 0111");
  });

  it("matches classes however they are written", () => {
    expect(matchArm("Pry 1B", ARMS)?.id).toBe(3);
    expect(matchArm("primary 1 a", ARMS)?.id).toBe(2);
    expect(matchArm("P1A", ARMS)?.id).toBe(2);
    expect(matchArm("Basic 5", ARMS)?.id).toBe(4);        // one arm only
    expect(matchArm("Primary 1", ARMS)).toBeNull();       // two arms: the person chooses
    expect(matchArm("JSS1B", ARMS)?.id).toBe(5);
    expect(matchArm("Nur. 2A", ARMS)?.id).toBe(1);
    expect(matchArm("K.G 1", ARMS)?.id).toBe(6);
    expect(matchArm("Year 9", ARMS)).toBeNull();
  });

  it("finds the columns below a title and reads each student", () => {
    const csv = parseCsv([
      "GREENFIELD MODEL SCHOOL,,,,,,",
      "Class register 2025/2026,,,,,,",
      "S/N,Name of Pupil,Sex,D.O.B,Class,Parent/Guardian,Phone No",
      '1,"ADEBAYO, Tolu Grace",F,14/03/2017,Pry 1B,mrs kemi adebayo,8035550111',
      "2,OKAFOR Emeka,M,2016-11-02,P1A,,",
      "3,Bello Aisha,,31/13/2016,Year 9,,0803 555",
      ",,,,,,",
      "Total,,,,,,",
    ].join("\n"));
    expect(findColumns(csv)?.headerRow).toBe(2);
    const { rows, found } = sheetToRows(csv, { arms: ARMS, defaultArmId: 4, order: "surname_first" });
    expect(found).toBe(true);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ surname: "Adebayo", first_name: "Tolu", middle_name: "Grace", gender: "female", date_of_birth: "2017-03-14",
      arm_id: 3, parent_name: "Mrs Kemi Adebayo", parent_phone: "08035550111" });
    expect(rows[1]).toMatchObject({ surname: "Okafor", first_name: "Emeka", gender: "male", arm_id: 2 });
    expect(rows[2]).toMatchObject({ surname: "Bello", first_name: "Aisha", gender: "", date_of_birth: "", arm_id: 4 });
    expect(rows[2].notes.join(" ")).toMatch(/could not be read/);
    expect(rows[2].notes.join(" ")).toMatch(/not one of the school's classes/);
    expect(rows[2].notes.join(" ")).toMatch(/Check which is the surname/);
  });

  it("uses separate surname and first-name columns, and an Excel tab named after a class", () => {
    const t = [["Surname", "First name", "Other names", "Gender"], ["EZE", "chidera", "", "female"]];
    const { rows } = sheetToRows(t, { arms: ARMS, defaultArmId: null, order: "surname_first", sheetName: "Pry 5" });
    expect(rows[0]).toMatchObject({ surname: "Eze", first_name: "Chidera", gender: "female", arm_id: 4, notes: [] });
    expect(sheetToRows([["Pupils"], ["Tolu"]], { arms: ARMS, defaultArmId: null, order: "surname_first" }).found).toBe(false);
  });

  it("marks what the AI was unsure of, and genders it suggested from names", () => {
    const rows = aiToRows([
      { surname: "ADEYEMI", first_name: "Kunle", middle_name: "", gender: "male", gender_from: "name", date_of_birth: "2016-05-01", class: "Pry 1A",
        admission_no: "", parent_name: "", parent_phone: "", unclear: true, note: "surname smudged" },
      { surname: "Okon", first_name: "Ini", middle_name: "", gender: "female", gender_from: "list", date_of_birth: "", class: "",
        admission_no: "GMS/2019/0004", parent_name: "", parent_phone: "", unclear: false, note: "" },
      { surname: "", first_name: "", middle_name: "", gender: "", gender_from: "", date_of_birth: "", class: "", admission_no: "", parent_name: "", parent_phone: "", unclear: false, note: "" },
    ], { arms: ARMS, defaultArmId: 6 });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ surname: "Adeyemi", gender_guessed: true, arm_id: 2 });
    expect(rows[0].notes[0]).toMatch(/surname smudged/);
    expect(rows[1]).toMatchObject({ gender_guessed: false, arm_id: 6, admission_no: "GMS/2019/0004" });
  });

  it("a photo is sent to the AI as an image, and what it could not read is reported", async () => {
    const { readStudentsWithAi } = await import("@/lib/ai/import");
    const { aiErrorMessage } = await import("@/lib/ai/client");
    const g = globalThis as unknown as { __termlyAi?: unknown };
    const sent: unknown[] = [];
    let stop = "end_turn";
    // A stand-in for the provider: this checks Termly's handling, not the AI's reading.
    g.__termlyAi = { beta: { messages: { parse: async (p: { messages: { content: unknown }[] }) => {
      sent.push(p.messages[0].content);
      return { stop_reason: stop, model: "test-model", usage: { input_tokens: 1500, output_tokens: 700 },
        parsed_output: stop === "end_turn" ? { students: [{ surname: "OKON", first_name: "Ini", middle_name: "", gender: "female", gender_from: "list",
          date_of_birth: "", class: "", admission_no: "", parent_name: "", parent_phone: "", unclear: false, note: "" }] } : null };
    } } } };
    process.env.ANTHROPIC_API_KEY = "configured-for-test";
    try {
      const r = await readStudentsWithAi({ kind: "image", mediaType: "image/jpeg", base64: "AAAA" });
      expect(r.students[0].surname).toBe("OKON");
      expect(r.inputTokens).toBe(1500);
      expect((sent[0] as { type: string }[])[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } });
      stop = "max_tokens";
      expect(aiErrorMessage(await readStudentsWithAi({ kind: "table", text: "a | b" }).catch((e) => e))).toMatch(/too long/);
    } finally {
      delete g.__termlyAi;
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it("a student can now be saved without a date of birth, and only by the school's administrators", async () => {
    const { schools: S, users: U } = await lookup();
    await asApp(U["principal@greenfield.example"], S.GMS, async (c) => {
      expect(await attempt(c, `insert into students(school_id, admission_no, first_name, last_name, gender, admitted_on)
        values (1, 'IMP/0001', 'Tolu', 'Adebayo', 'female', '2026-09-14')`)).toBeNull();
    });
    await asApp(U["ngozi.okafor@greenfield.example"], S.GMS, async (c) => {
      expect(await attempt(c, `insert into students(school_id, admission_no, first_name, last_name, gender, admitted_on)
        values (1, 'IMP/0002', 'Tolu', 'Adebayo', 'female', '2026-09-14')`)).not.toBeNull();
    });
    await asApp(U["head@crestview.example"], S.CVA, async (c) => {
      expect(await attempt(c, `insert into students(school_id, admission_no, first_name, last_name, gender, admitted_on)
        values (1, 'IMP/0003', 'Tolu', 'Adebayo', 'female', '2026-09-14')`)).not.toBeNull();
    });
  });
});
