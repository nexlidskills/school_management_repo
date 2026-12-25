import "server-only";
import { z } from "zod/v4";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AI_MODEL, AiOutputError, aiClient } from "./client";
import type { AiStudent } from "@/lib/import/students";

const Student = z.object({
  surname: z.string(),
  first_name: z.string(),
  middle_name: z.string(),
  gender: z.enum(["male", "female", ""]),
  gender_from: z.enum(["list", "name", ""]),
  date_of_birth: z.string(),
  class: z.string(),
  admission_no: z.string(),
  parent_name: z.string(),
  parent_phone: z.string(),
  unclear: z.boolean(),
  note: z.string(),
});
const Output = z.object({ students: z.array(Student) });

const SYSTEM = `You read old student records for a Nigerian school (class registers, admission lists, attendance books, printed or handwritten) and copy each student into structured rows. A person at the school checks every row before anything is saved.

Rules:
- One entry per student, in the order they appear. Skip headings, totals, signatures and blank lines.
- Copy names exactly as written; do not correct spellings or invent missing parts. Leave a field "" when the list does not show it.
- Nigerian registers usually write the SURNAME first, often in capitals. Put the surname in "surname", the first (given) name in "first_name" and any other names in "middle_name".
- gender: use what the list shows (M/F, Boy/Girl, separate boys and girls sections) and set gender_from "list". If the list does not show it, you may suggest it from a clearly male or female first name, with gender_from "name"; if unsure, leave gender "" and gender_from "".
- date_of_birth: write it as YYYY-MM-DD. Dates in Nigeria are day first (03/04/2016 is 3 April 2016). Leave "" if not shown.
- class: the class as written, if the list shows it (e.g. "Pry 2B", "JSS 1").
- parent_phone: copy digits as written. Never make up a number.
- unclear: true when part of the row is hard to read or you are not sure; say which part in "note" (short). Otherwise note "".`;

export type ImportInput =
  | { kind: "image"; mediaType: "image/jpeg" | "image/png" | "image/webp"; base64: string }
  | { kind: "table"; text: string };

export type ImportResult = { students: AiStudent[]; inputTokens: number; outputTokens: number; model: string };

/** Asks Claude to read students from a photo of a list, or from a spreadsheet whose columns Termly did not recognise. */
export async function readStudentsWithAi(input: ImportInput): Promise<ImportResult> {
  const client = aiClient();
  const content = input.kind === "image"
    ? [
        { type: "image" as const, source: { type: "base64" as const, media_type: input.mediaType, data: input.base64 } },
        { type: "text" as const, text: "Copy every student on this page." },
      ]
    : [{ type: "text" as const, text: `This is a spreadsheet from the school, one line per row, cells separated by " | ". Copy every student.\n\n${input.text}` }];
  let inputTokens = 0, outputTokens = 0;
  for (let attempt = 1; ; attempt++) {
    const res = await client.beta.messages.parse({
      model: AI_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(Output) },
      system: SYSTEM,
      messages: [{ role: "user", content }],
    });
    inputTokens += res.usage.input_tokens ?? 0;
    outputTokens += res.usage.output_tokens ?? 0;
    if (res.stop_reason === "schema_enforcement_failed" && attempt < 2) continue;
    if (res.stop_reason === "refusal") throw new AiOutputError("The AI service declined to read this file.");
    if (res.stop_reason === "max_tokens") throw new AiOutputError("The list is too long to read at once. Split it into smaller photos or files.");
    if (res.stop_reason !== "end_turn" || !res.parsed_output) throw new AiOutputError("The AI service could not read the list. Please try again.");
    return { students: res.parsed_output.students, inputTokens, outputTokens, model: res.model };
  }
}

/** Suggests genders from first names only (no other details are sent). */
export async function suggestGenders(firstNames: string[]): Promise<{ map: Map<string, "male" | "female">; inputTokens: number; outputTokens: number; model: string }> {
  const client = aiClient();
  const names = [...new Set(firstNames.map((n) => n.trim()).filter(Boolean))].slice(0, 500);
  const res = await client.beta.messages.parse({
    model: AI_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(z.object({ names: z.array(z.object({ name: z.string(), gender: z.enum(["male", "female", "unsure"]) })) })) },
    messages: [{ role: "user", content: `These are first names of pupils in a Nigerian school. For each, say whether it is usually a boy's (male) or girl's (female) name, or "unsure" if it is used for both or you do not know.\n\n${names.join("\n")}` }],
  });
  const map = new Map<string, "male" | "female">();
  if (res.stop_reason === "end_turn" && res.parsed_output)
    for (const n of res.parsed_output.names) if (n.gender !== "unsure") map.set(n.name.trim().toLowerCase(), n.gender);
  return { map, inputTokens: res.usage.input_tokens ?? 0, outputTokens: res.usage.output_tokens ?? 0, model: res.model };
}
