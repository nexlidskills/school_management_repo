"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  approveClassList, importStudents, readStudentFile, rejectClassList, submitClassList, updateClassList, withdrawClassList,
} from "@/app/actions/import";
import { emptyRow, type ImportRow } from "@/lib/import/students";

type Arm = { id: number; label: string; students: number };
const STORE = "termly.import.rows";

/** Phone photos are large: shrink to at most 2000 px on the long side, as JPEG, before uploading. */
async function shrinkPhoto(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/heic") return file;
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file;
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.85));
  return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
}

/**
 * import: an administrator or bursar saves the students straight away.
 * submit: a class teacher sends their own class's list for approval.
 * review: an administrator or bursar checks a list a teacher sent, then approves or rejects it.
 * edit: the teacher corrects a list they sent that is still waiting.
 */
export type ImportMode = "import" | "submit" | "review" | "edit";

export function ImportTool({ arms, session, ai, aiNote, mode = "import", listId, initialRows, fixedArmId, canWithdraw }: {
  arms: Arm[]; session: string; ai: boolean; aiNote: string | null;
  mode?: ImportMode; listId?: number; initialRows?: ImportRow[]; fixedArmId?: number; canWithdraw?: boolean;
}) {
  const router = useRouter();
  const STORE_KEY = mode === "import" ? STORE : mode === "submit" ? `${STORE}.submit` : null;
  const oneClass = mode !== "import";
  const [rows, setRows] = useState<ImportRow[]>(initialRows ?? []);
  const [sources, setSources] = useState<string[]>([]);
  const [armId, setArmId] = useState<string>(fixedArmId ? String(fixedArmId) : oneClass && arms.length === 1 ? String(arms[0].id) : "");
  const [note, setNote] = useState("");
  const [order, setOrder] = useState("surname_first");
  const [messages, setMessages] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  // Keep the list while the person checks it, so a reload does not lose the work.
  useEffect(() => {
    if (!STORE_KEY) return;
    try {
      const s = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "null");
      // Restoring from the browser's storage can only happen after the first render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (s?.rows?.length) { setRows(s.rows); setSources(s.sources ?? []); if (s.armId && oneClass) setArmId(s.armId); }
    } catch { /* ignore */ }
  }, [STORE_KEY, oneClass]);
  useEffect(() => {
    if (!STORE_KEY) return;
    if (rows.length) sessionStorage.setItem(STORE_KEY, JSON.stringify({ rows, sources, armId }));
    else sessionStorage.removeItem(STORE_KEY);
  }, [rows, sources, armId, STORE_KEY]);

  async function read(files: FileList | null) {
    if (!files?.length) return;
    setError(null); setDone(null);
    if (oneClass && !armId) { setError("Choose the class first."); return; }
    const found: ImportRow[] = [];
    const notes: string[] = [];
    for (const [i, f] of [...files].entries()) {
      setBusy(`Reading ${f.name}${files.length > 1 ? ` (${i + 1} of ${files.length})` : ""}…${f.type.startsWith("image/") ? " The AI can take up to a minute for a photo." : ""}`);
      const fd = new FormData();
      fd.set("file", f.type.startsWith("image/") ? await shrinkPhoto(f) : f);
      fd.set("arm_id", armId);
      fd.set("order", order);
      try {
        const r = await readStudentFile(fd);
        if (r.error) notes.push(`${f.name}: ${r.error}`);
        else {
          found.push(...(r.rows ?? []));
          if (r.message) notes.push(r.message);
          setSources((s) => [...s, f.name]);
        }
      } catch {
        notes.push(`${f.name}: could not be read. Please try again.`);
      }
    }
    setBusy(null);
    if (oneClass) for (const r of found) r.arm_id = Number(armId);
    setRows((old) => [...old, ...found]);
    setMessages(notes);
    if (!found.length && notes.length) setError(notes.join(" "));
  }

  const update = (key: string, patch: Partial<ImportRow>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setRowErrors((e) => { const n = { ...e }; delete n[key]; return n; });
  };

  const finish = (r: { ok?: string; error?: string; rowErrors?: Record<string, string> }, clear: boolean) => {
    if (r.ok) {
      setDone(r.ok); setRowErrors({});
      if (clear) { setRows([]); setSources([]); setMessages([]); setNote(""); }
      router.refresh();
    } else {
      setError(r.error ?? "That did not work. Please try again.");
      setRowErrors(r.rowErrors ?? {});
    }
  };
  const label = arms.find((a) => String(a.id) === armId)?.label ?? "";
  const n = `${rows.length} student${rows.length === 1 ? "" : "s"}`;

  function save() {
    setError(null); setDone(null);
    if (mode === "import") {
      if (!confirm(`Import ${n} into ${session}?`)) return;
      startSaving(async () => finish(await importStudents(JSON.stringify(rows), sources.join(", ")), true));
    } else if (mode === "submit") {
      if (!confirm(`Send ${n} in ${label} for approval?`)) return;
      startSaving(async () => finish(await submitClassList(JSON.stringify(rows), sources.join(", "), Number(armId), note), true));
    } else if (mode === "edit") {
      startSaving(async () => finish(await updateClassList(listId!, JSON.stringify(rows)), false));
    } else {
      if (!confirm(`Approve and admit ${n} into ${label}, ${session}? This creates the students, families and admission numbers.`)) return;
      startSaving(async () => {
        const r = await approveClassList(listId!, JSON.stringify(rows));
        finish(r, false);
        if (r.ok) router.push("/students/import/lists?done=approved");
      });
    }
  }
  function reject() {
    const why = prompt("Why are you sending this list back? The teacher will see this.");
    if (why === null) return;
    setError(null);
    startSaving(async () => {
      const r = await rejectClassList(listId!, why);
      finish(r, false);
      if (r.ok) router.push("/students/import/lists?done=rejected");
    });
  }
  function withdraw() {
    if (!confirm("Withdraw this list? Nothing will be saved.")) return;
    startSaving(async () => {
      const r = await withdrawClassList(listId!);
      finish(r, false);
      if (r.ok) router.push("/students/import");
    });
  }

  const missingGender = rows.filter((r) => !r.gender).length;
  const guessed = rows.filter((r) => r.gender_guessed).length;
  const noClass = oneClass ? 0 : rows.filter((r) => !r.arm_id).length;
  const flagged = rows.filter((r) => r.notes.length).length;

  return (
    <>
      {done ? (
        <div role="status" className="my-3 rounded-lg bg-ok-bg px-4 py-3 text-sm text-teal">
          {done}{" "}
          {mode === "import" ? <><Link href="/students" className="font-bold underline">See the students</Link>. You can add dates of birth, parents and photos on each student&apos;s page.</> : null}
        </div>
      ) : null}
      {error ? <div role="alert" className="my-3 rounded-lg bg-red-bg px-4 py-3 text-sm text-red">{error}</div> : null}

      <section className="mb-6 rounded-lg border border-rule p-4">
        <h2 className="text-lg">1. Choose the list</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {oneClass ? (
            <label className="block text-sm">
              <span className="mb-1 block font-semibold">Class</span>
              {fixedArmId || arms.length === 1 ? (
                <span className="input flex items-center bg-soft font-semibold">{label}</span>
              ) : (
                <select className="input" value={armId} disabled={rows.length > 0}
                  onChange={(e) => setArmId(e.target.value)}>
                  <option value="">Choose your class…</option>
                  {arms.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              )}
              <span className="mt-1 block text-xs text-muted">Every student in this list goes into {label || "this class"}.</span>
            </label>
          ) : (
            <label className="block text-sm">
              <span className="mb-1 block font-semibold">Class for these students</span>
              <select className="input" value={armId} onChange={(e) => setArmId(e.target.value)}>
                <option value="">Take it from the list</option>
                {arms.map((a) => <option key={a.id} value={a.id}>{a.label} ({a.students} now)</option>)}
              </select>
              <span className="mt-1 block text-xs text-muted">If the list has a Class column, or one Excel tab per class, Termly uses that.</span>
            </label>
          )}
          <label className="block text-sm">
            <span className="mb-1 block font-semibold">Full names are written</span>
            <select className="input" value={order} onChange={(e) => setOrder(e.target.value)}>
              <option value="surname_first">Surname first (ADEBAYO Tolu Grace)</option>
              <option value="first_name_first">First name first (Tolu Grace Adebayo)</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-semibold">File</span>
            <input type="file" className="input py-2" multiple disabled={!!busy || saving}
              accept={ai ? ".xlsx,.csv,image/jpeg,image/png,image/webp" : ".xlsx,.csv"}
              onChange={(e) => { void read(e.target.files); e.target.value = ""; }} />
            <span className="mt-1 block text-xs text-muted">
              Excel (.xlsx) or CSV{ai ? ", or photos of the register (one page per photo, flat and well lit)" : ""}. You can choose several.{" "}
              <Link href="/students/import/template" prefetch={false} className="text-teal underline">Download the template</Link>
            </span>
          </label>
        </div>
        {aiNote ? <p className="mt-3 text-sm text-muted">{aiNote}</p> : null}
        {ai ? <p className="mt-2 text-xs text-muted">Photos, and lists whose columns Termly does not recognise, are read by the AI assistant. The AI can misread handwriting, so check every row.</p> : null}
        {busy ? <p role="status" className="mt-3 rounded-lg bg-soft px-4 py-3 text-sm">{busy}</p> : null}
        {messages.length && !error ? <ul className="mt-3 space-y-1 text-sm">{messages.map((m, i) => <li key={i}>{m}</li>)}</ul> : null}
      </section>

      {rows.length ? (
        <section className="mb-6">
          <div className="mb-3 flex flex-wrap items-end gap-3 border-b border-rule pb-2">
            <h2 className="flex-1 text-lg">2. Check and correct ({rows.length} student{rows.length === 1 ? "" : "s"})</h2>
            {oneClass ? null : <label className="text-sm">
              <span className="mr-2">Put all in</span>
              <select className="input inline-block w-auto py-1" value="" onChange={(e) => {
                const id = Number(e.target.value);
                if (id) setRows((rs) => rs.map((r) => ({ ...r, arm_id: id })));
              }}>
                <option value="">Choose a class…</option>
                {arms.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </label>}
            <button type="button" className="btn btn-ghost btn-sm" disabled={oneClass && !armId} onClick={() => setRows((rs) => [...rs, emptyRow(Number(armId) || null)])}>Add a row</button>
            {mode === "import" || mode === "submit" ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (confirm("Clear the whole list? Nothing has been saved.")) { setRows([]); setSources([]); setMessages([]); } }}>Clear the list</button>
            ) : null}
          </div>
          <p className="mb-3 text-sm text-muted">
            Correct anything that is wrong by typing in the boxes. Rows marked in amber need a look.
            {missingGender ? ` ${missingGender} without a gender.` : ""}{guessed ? ` ${guessed} gender(s) suggested by the AI from the first name.` : ""}
            {noClass ? ` ${noClass} without a class.` : ""}{flagged ? ` ${flagged} with a note.` : ""} Date of birth, admission number and parent are optional:
            a missing admission number is given the next one automatically.
          </p>
          <div className="tbl-wrap max-w-full overflow-x-auto">
            <table className="tbl min-w-[1480px]">
              <thead>
                <tr><th>#</th><th>Surname</th><th>First name</th><th>Other names</th><th>Gender</th><th>Date of birth</th><th>Class</th>
                  <th>Admission no.</th><th>Parent name</th><th>Parent phone</th><th></th></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const warn = r.notes.length > 0 || !r.gender || r.gender_guessed || (!oneClass && !r.arm_id);
                  const err = rowErrors[r.key];
                  const cell = "input min-h-0 px-2 py-1 text-sm";
                  const w = (cls: string) => `${cell} ${cls}`;
                  return [
                    <tr key={r.key} className={err ? "bg-red-bg" : warn ? "bg-amber-bg/50" : ""}>
                      <td className="text-sm text-muted tabular-nums">{i + 1}</td>
                      <td><input aria-label={`Row ${i + 1} surname`} className={w("w-36")} value={r.surname} maxLength={60} onChange={(e) => update(r.key, { surname: e.target.value })} /></td>
                      <td><input aria-label={`Row ${i + 1} first name`} className={w("w-36")} value={r.first_name} maxLength={60} onChange={(e) => update(r.key, { first_name: e.target.value })} /></td>
                      <td><input aria-label={`Row ${i + 1} other names`} className={w("w-36")} value={r.middle_name} maxLength={60} onChange={(e) => update(r.key, { middle_name: e.target.value })} /></td>
                      <td>
                        <select aria-label={`Row ${i + 1} gender`} className={w(`min-w-28 ${r.gender_guessed ? "border-amber" : ""}`)} value={r.gender}
                          onChange={(e) => update(r.key, { gender: e.target.value as ImportRow["gender"], gender_guessed: false })}>
                          <option value="">—</option><option value="male">Male</option><option value="female">Female</option>
                        </select>
                        {r.gender_guessed ? <span className="block text-xs text-amber">Suggested</span> : null}
                      </td>
                      <td><input aria-label={`Row ${i + 1} date of birth`} type="date" className={w("w-40")} value={r.date_of_birth} onChange={(e) => update(r.key, { date_of_birth: e.target.value })} /></td>
                      <td>
                        {oneClass ? <span className="block min-w-28 text-sm">{label}</span> : (
                        <select aria-label={`Row ${i + 1} class`} className={w("min-w-40")} value={r.arm_id ?? ""} onChange={(e) => update(r.key, { arm_id: Number(e.target.value) || null })}>
                          <option value="">Choose…</option>
                          {arms.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                        </select>)}
                        {r.class_text ? <span className="block text-xs text-muted">List: {r.class_text}</span> : null}
                      </td>
                      <td><input aria-label={`Row ${i + 1} admission number`} className={w("w-36")} value={r.admission_no} maxLength={30} placeholder="Automatic" onChange={(e) => update(r.key, { admission_no: e.target.value })} /></td>
                      <td><input aria-label={`Row ${i + 1} parent name`} className={w("w-44")} value={r.parent_name} maxLength={120} onChange={(e) => update(r.key, { parent_name: e.target.value })} /></td>
                      <td><input aria-label={`Row ${i + 1} parent phone`} className={w("w-40")} value={r.parent_phone} inputMode="tel" maxLength={40} onChange={(e) => update(r.key, { parent_phone: e.target.value })} /></td>
                      <td><button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>Remove</button></td>
                    </tr>,
                    err || r.notes.length ? (
                      <tr key={`${r.key}-n`} className={err ? "bg-red-bg" : "bg-amber-bg/50"}>
                        <td></td>
                        <td colSpan={10} className="pt-0 text-xs">
                          {err ? <span className="mr-3 font-semibold text-red">{err}</span> : null}
                          {r.notes.map((n, j) => <span key={j} className="mr-3 text-amber">{n}</span>)}
                          {r.notes.length ? <button type="button" className="text-teal underline" onClick={() => update(r.key, { notes: [] })}>Checked</button> : null}
                        </td>
                      </tr>
                    ) : null,
                  ];
                })}
              </tbody>
            </table>
          </div>
          {mode === "submit" ? (
            <label className="mt-4 block max-w-xl text-sm">
              <span className="mb-1 block font-semibold">Note for the office (optional)</span>
              <input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Two new pupils joined this week" />
            </label>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" className="btn" disabled={saving || !!busy || (oneClass && !armId)} onClick={save}>
              {saving ? "Saving…" : mode === "import" ? `Import ${n}` : mode === "submit" ? `Send ${n} for approval`
                : mode === "edit" ? "Save changes" : `Approve and admit ${n}`}
            </button>
            {mode === "review" ? <button type="button" className="btn btn-ghost" disabled={saving} onClick={reject}>Send back to the teacher</button> : null}
            {mode === "edit" && canWithdraw ? <button type="button" className="btn btn-ghost" disabled={saving} onClick={withdraw}>Withdraw the list</button> : null}
            <span className="text-sm text-muted">
              {mode === "import" ? `They are admitted into the current session, ${session}, all together. If any row has a problem, nothing is saved until it is fixed.`
                : mode === "submit" ? "Nothing is saved as students yet. The principal, a school administrator or the bursar checks the list and approves it."
                : mode === "edit" ? "The list is still waiting for approval. You can correct it until it is approved."
                : `Approving creates the students in ${session}, with families and admission numbers, all together.`}
            </span>
          </div>
        </section>
      ) : null}
    </>
  );
}
