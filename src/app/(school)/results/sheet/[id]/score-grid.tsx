"use client";

import { startTransition, useActionState, useState } from "react";
import type { FormState } from "@/app/actions/auth";
import { saveScores } from "@/app/actions/results";
import { Notice } from "@/components/ui";

type Student = { id: number; name: string; admission_no: string };
type Comp = { id: number; short_name: string; name: string; max_score: number };
type Band = { grade: string; min_score: number };

function gradeOf(total: number, bands: Band[]) {
  return [...bands].sort((a, b) => b.min_score - a.min_score).find((b) => total >= b.min_score)?.grade ?? "";
}

/**
 * Score entry grid: one row per student, one box per assessment component,
 * with the running total and grade. "Save draft" keeps working; "Submit"
 * saves and sends the sheet to the class teacher. The server checks every
 * score again (and the database checks it a third time).
 */
export function ScoreGrid({ sheetId, students, comps, initial, bands, subject }: {
  sheetId: number; students: Student[]; comps: Comp[]; initial: Record<string, number>; bands: Band[]; subject: string;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, String(v)])));
  const [state, act, pending] = useActionState<FormState, FormData>((s, f) => saveScores(s, f), undefined);

  const rowTotal = (sid: number) => {
    let total = 0, n = 0;
    for (const c of comps) {
      const v = values[`${sid}:${c.id}`];
      if (v !== undefined && v.trim() !== "" && !Number.isNaN(Number(v))) { total += Number(v); n++; }
    }
    return { total, n };
  };
  const bad = (c: Comp, v: string | undefined) =>
    v !== undefined && v.trim() !== "" && (!/^\d{1,3}(\.\d)?$/.test(v.trim()) || Number(v) > c.max_score);

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const data = new FormData(e.currentTarget);
        if (submitter?.value === "submit") {
          if (!window.confirm(`Submit ${subject} scores to the class teacher? You will not be able to change them unless they are returned to you.`)) return;
          data.set("intent", "submit");
        }
        startTransition(() => act(data));
      }}
    >
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      {state?.ok ? <Notice tone="ok">{state.ok}</Notice> : null}
      <input type="hidden" name="sheet_id" value={sheetId} />
      <div className="tbl-wrap max-w-full overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>#</th><th>Student</th>
              {comps.map((c) => <th key={c.id} className="text-center" title={c.name}>{c.short_name}<span className="block text-xs font-normal">/{c.max_score}</span></th>)}
              <th className="text-right">Total</th><th>Grade</th>
            </tr>
          </thead>
          <tbody>
            {students.map((s, i) => {
              const t = rowTotal(s.id);
              return (
                <tr key={s.id}>
                  <td className="tabular-nums text-muted">{i + 1}</td>
                  <td className="whitespace-nowrap"><b>{s.name}</b><br /><span className="text-xs text-muted">{s.admission_no}</span></td>
                  {comps.map((c) => {
                    const k = `${s.id}:${c.id}`;
                    return (
                      <td key={c.id} className="text-center">
                        <input
                          name={`sc_${s.id}_${c.id}`} value={values[k] ?? ""} inputMode="decimal" autoComplete="off"
                          aria-label={`${c.short_name} for ${s.name}`} aria-invalid={bad(c, values[k])}
                          onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
                          style={{ width: "4.5rem" }} className={`input min-h-9 px-2 py-1 text-center tabular-nums ${bad(c, values[k]) ? "border-red text-red" : ""}`}
                        />
                      </td>
                    );
                  })}
                  <td className="text-right font-semibold tabular-nums">{t.n ? t.total : ""}</td>
                  <td>{t.n === comps.length ? gradeOf(t.total, bands) : t.n ? <span className="text-xs text-muted">incomplete</span> : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted">Leave a whole row empty for a student who does not take this subject. Scores may have one decimal place.</p>
      <div className="flex flex-wrap gap-3">
        <button className="btn btn-ghost" value="save" disabled={pending}>{pending ? "Saving…" : "Save draft"}</button>
        <button className="btn" value="submit" disabled={pending}>Save and submit to class teacher</button>
      </div>
    </form>
  );
}
