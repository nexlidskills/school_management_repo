import { fmtScore, ordinal, SKILL_LABELS, TRAIT_SCALE, type Snapshot } from "@/lib/results";
import { formatDate } from "@/components/ui";

/** A published report card, drawn from its stored snapshot (never from live data). */
export function ReportCard({ s, logoUrl }: { s: Snapshot; logoUrl?: string | null }) {
  const a = s.assessment;
  const affective = s.traits.filter((t) => t.kind === "affective");
  const psycho = s.traits.filter((t) => t.kind === "psychomotor");
  const domains = [...new Set(s.skills.map((x) => x.domain))];
  return (
    <article className="paper report-card mx-auto max-w-4xl rounded-lg border border-rule p-4 sm:p-8">
      <header className="relative mb-4 border-b-[3px] border-teal pb-3 text-center">
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoUrl} alt={`${s.school.name} logo`} className="mx-auto mb-2 h-16 w-16 object-contain sm:absolute sm:top-0 sm:left-0 sm:m-0 sm:h-20 sm:w-20" />
        ) : null}
        <h2 className="text-2xl text-teal">{s.school.name}</h2>
        <p className="text-sm text-muted">{s.school.address}{s.school.phone ? ` · ${s.school.phone}` : ""}{s.school.email ? ` · ${s.school.email}` : ""}</p>
        {s.school.motto ? <p className="text-sm italic text-muted">“{s.school.motto}”</p> : null}
        <p className="mt-2 font-semibold uppercase tracking-wide">{s.term.name} report, {s.term.session} session</p>
      </header>

      <dl className="mb-4 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
        <div><dt className="text-muted">Name</dt><dd className="font-semibold">{s.student.name}</dd></div>
        <div><dt className="text-muted">Admission no.</dt><dd>{s.student.admission_no}</dd></div>
        <div><dt className="text-muted">Class</dt><dd>{s.class.name}</dd></div>
        <div><dt className="text-muted">Students in class</dt><dd>{s.class.size}</dd></div>
        <div><dt className="text-muted">Gender</dt><dd>{s.student.gender === "male" ? "Male" : "Female"}</dd></div>
        <div><dt className="text-muted">Attendance</dt><dd>{s.attendance.days_marked ? `${s.attendance.present} of ${s.attendance.days_marked} days` : "Not recorded"}</dd></div>
        <div><dt className="text-muted">Term ended</dt><dd>{formatDate(s.term.ends_on)}</dd></div>
        <div><dt className="text-muted">Next term begins</dt><dd>{formatDate(s.term.next_term_begins_on)}</dd></div>
      </dl>

      {a.uses_scores ? (
        <>
          <div className="tbl-wrap max-w-full overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Subject</th>
                  {a.components.map((c) => <th key={c.short_name} className="text-right" title={c.name}>{c.short_name} <span className="font-normal">/{c.max}</span></th>)}
                  <th className="text-right">Total</th><th>Grade</th><th>Remark</th>
                  {a.show_positions ? <th className="text-right">Position</th> : null}
                  <th className="text-right">Class avg.</th><th className="text-right">High</th><th className="text-right">Low</th>
                </tr>
              </thead>
              <tbody>
                {s.subjects.map((x) => (
                  <tr key={x.code}>
                    <td className="font-semibold">{x.subject}</td>
                    {x.scores.map((v, i) => <td key={i} className="text-right tabular-nums">{fmtScore(v)}</td>)}
                    <td className="text-right font-semibold tabular-nums">{fmtScore(x.total)}</td>
                    <td>{x.grade}</td>
                    <td className="text-sm">{x.remark}</td>
                    {a.show_positions ? <td className="text-right tabular-nums">{ordinal(x.position)}</td> : null}
                    <td className="text-right tabular-nums">{fmtScore(x.class_average, 2)}</td>
                    <td className="text-right tabular-nums">{fmtScore(x.highest)}</td>
                    <td className="text-right tabular-nums">{fmtScore(x.lowest)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="my-4 grid grid-cols-2 border-y border-rule border-t-[3px] border-t-teal sm:grid-cols-4">
            <Box label="Subjects" value={s.summary.subjects_taken ?? "—"} />
            <Box label="Total score" value={fmtScore(s.summary.total)} />
            <Box label="Average" value={`${fmtScore(s.summary.average, 2)}${s.summary.grade ? ` (${s.summary.grade})` : ""}`} />
            {a.show_positions ? <Box label="Position in class" value={`${ordinal(s.summary.position)} of ${s.summary.class_size}`} /> : null}
          </div>
        </>
      ) : null}

      {a.uses_skills && s.skills.length ? (
        <section className="mb-4">
          <h3 className="mb-2 text-lg">Learning and development</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {domains.map((d) => (
              <table key={d} className="tbl">
                <thead><tr><th>{d}</th><th className="text-right">Rating</th></tr></thead>
                <tbody>
                  {s.skills.filter((x) => x.domain === d).map((x) => (
                    <tr key={x.skill}><td className="text-sm">{x.skill}</td><td className="text-right text-sm font-semibold">{SKILL_LABELS[x.rating] ?? x.rating}</td></tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
        </section>
      ) : null}

      {s.traits.length ? (
        <section className="mb-4 grid gap-3 sm:grid-cols-2">
          {[["Behaviour", affective], ["Skills and activities", psycho]].map(([title, list]) => (list as Snapshot["traits"]).length ? (
            <table key={title as string} className="tbl">
              <thead><tr><th>{title as string}</th><th className="text-right">Rating</th></tr></thead>
              <tbody>{(list as Snapshot["traits"]).map((t) => (
                <tr key={t.name}><td className="text-sm">{t.name}</td><td className="text-right text-sm"><b>{t.rating}</b> <span className="text-muted">{TRAIT_SCALE[t.rating]}</span></td></tr>
              ))}</tbody>
            </table>
          ) : null)}
        </section>
      ) : null}

      <section className="grid gap-3 text-sm sm:grid-cols-2">
        <div className="rounded-lg bg-soft p-3"><b className="block">Class teacher{s.class.class_teacher ? ` (${s.class.class_teacher})` : ""}</b>{s.comments.class_teacher || "—"}</div>
        <div className="rounded-lg bg-soft p-3"><b className="block">Principal</b>{s.comments.principal || "—"}</div>
      </section>

      {a.uses_scores ? (
        <p className="mt-4 text-xs text-muted">
          Grading ({a.grading}): {a.grade_bands.map((b, i) => {
            const upper = i === 0 ? 100 : Number(a.grade_bands[i - 1].min_score) - (Number.isInteger(Number(a.grade_bands[i - 1].min_score)) ? 1 : 0.01);
            return `${b.grade} ${Number(b.min_score)}–${upper}${b.remark ? ` ${b.remark}` : ""}`;
          }).join(" · ")}
          {a.show_positions ? ". Equal scores share a position." : "."}
        </p>
      ) : (
        <p className="mt-4 text-xs text-muted">Ratings: Not yet, Emerging, Developing, Secure.</p>
      )}
      <p className="mt-1 text-xs text-muted">Behaviour ratings: 5 Excellent, 4 Very good, 3 Good, 2 Fair, 1 Poor.{s.approved_by ? ` Approved by ${s.approved_by}.` : ""}</p>
    </article>
  );
}

function Box({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="border-rule px-4 py-3 sm:border-r last:border-r-0">
      <div className="text-xl font-bold tabular-nums leading-tight">{value}</div>
      <div className="text-[13px] text-muted">{label}</div>
    </div>
  );
}
