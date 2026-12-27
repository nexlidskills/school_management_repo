import "server-only";
import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { DEFAULT_PDF_BRAND, type PdfBrand } from "@/lib/branding";
import { fmtScore, ordinal, SKILL_LABELS, TRAIT_SCALE, type Snapshot } from "@/lib/results";

const TEAL = "#0b5d63";
const MUTED = "#5b6670";
const RULE = "#d9dee2";

const st = StyleSheet.create({
  page: { padding: 28, fontSize: 9, fontFamily: "Helvetica", color: "#1b2329" },
  head: { borderBottomWidth: 2, borderBottomColor: TEAL, paddingBottom: 6, marginBottom: 8, alignItems: "center" },
  school: { fontSize: 16, fontFamily: "Helvetica-Bold" },
  muted: { color: MUTED },
  title: { marginTop: 4, fontFamily: "Helvetica-Bold", fontSize: 10, letterSpacing: 0.5 },
  grid: { flexDirection: "row", flexWrap: "wrap", marginBottom: 8 },
  cell: { width: "25%", marginBottom: 4 },
  label: { color: MUTED, fontSize: 7.5 },
  bold: { fontFamily: "Helvetica-Bold" },
  table: { borderTopWidth: 1, borderTopColor: RULE, marginBottom: 8 },
  tr: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: RULE, paddingVertical: 3 },
  th: { color: MUTED, fontFamily: "Helvetica-Bold", fontSize: 7.5 },
  num: { textAlign: "right" },
  summary: { flexDirection: "row", borderTopWidth: 2, borderTopColor: TEAL, borderBottomWidth: 1, borderBottomColor: RULE, marginBottom: 8 },
  sumBox: { flex: 1, padding: 5 },
  sumVal: { fontSize: 12, fontFamily: "Helvetica-Bold" },
  two: { flexDirection: "row", gap: 10, marginBottom: 8 },
  half: { flex: 1 },
  comment: { flex: 1, backgroundColor: "#f2f5f6", padding: 6, borderRadius: 3 },
  foot: { marginTop: 6, fontSize: 7, color: MUTED },
});

/** One table row; columns listed in `left` are left-aligned, the rest (numbers) right-aligned. */
function Row({ cells, widths, header = false, left = [0] }: { cells: (string | number)[]; widths: number[]; header?: boolean; left?: number[] }) {
  return (
    <View style={st.tr} wrap={false}>
      {cells.map((c, i) => (
        <Text key={i} style={[{ width: `${widths[i]}%`, paddingHorizontal: 2 }, header ? st.th : {}, left.includes(i) ? {} : st.num]}>
          {String(c)}
        </Text>
      ))}
    </View>
  );
}

/** One report card: one A4 page (more if the student takes many subjects). */
function ReportPage({ s, brand }: { s: Snapshot; brand: PdfBrand }) {
  const a = s.assessment;
  const compW = a.components.length;
  // Subject 22%, components share 30%, then total, grade, remark, position, avg, high, low.
  const widths = [22, ...a.components.map(() => 30 / compW), 8, 6, 12, ...(a.show_positions ? [6] : []), 6, 5, 5];
  const scale = 100 / widths.reduce((x, y) => x + y, 0);
  const w = widths.map((x) => x * scale);
  const textCols = [0, compW + 2, compW + 3];   // subject, grade, remark
  const traits = (kind: string) => s.traits.filter((t) => t.kind === kind);
  const domains = [...new Set(s.skills.map((x) => x.domain))];
  const date = (d: string | null) => (d ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(new Date(d)) : "—");

  return (
      <Page size="A4" style={st.page}>
        <View style={[st.head, { borderBottomColor: brand.accent, flexDirection: "row", gap: 10 }]}>
          {/* eslint-disable-next-line jsx-a11y/alt-text */}
          {brand.logo ? <Image src={brand.logo} style={{ width: 56, height: 56, objectFit: "contain" }} /> : null}
          <View style={{ flex: 1, alignItems: "center" }}>
            <Text style={[st.school, { color: brand.accent }]}>{s.school.name}</Text>
            <Text style={st.muted}>{[s.school.address, s.school.phone, s.school.email].filter(Boolean).join(" · ")}</Text>
            {s.school.motto ? <Text style={st.muted}>“{s.school.motto}”</Text> : null}
            <Text style={st.title}>{s.term.name.toUpperCase()} REPORT, {s.term.session} SESSION</Text>
          </View>
          {brand.logo ? <View style={{ width: 56 }} /> : null}
        </View>

        <View style={st.grid}>
          {([
            ["Name", s.student.name], ["Admission no.", s.student.admission_no], ["Class", s.class.name], ["Students in class", s.class.size],
            ["Gender", s.student.gender === "male" ? "Male" : "Female"],
            ["Attendance", s.attendance.days_marked ? `${s.attendance.present} of ${s.attendance.days_marked} days` : "Not recorded"],
            ["Term ended", date(s.term.ends_on)], ["Next term begins", date(s.term.next_term_begins_on)],
          ] as [string, string | number][]).map(([l, v]) => (
            <View key={l} style={st.cell}><Text style={st.label}>{l}</Text><Text style={l === "Name" ? st.bold : {}}>{String(v)}</Text></View>
          ))}
        </View>

        {a.uses_scores ? (
          <>
            <View style={st.table}>
              <Row header widths={w} left={textCols} cells={["Subject", ...a.components.map((c) => `${c.short_name} /${c.max}`), "Total", "Grade", "Remark", ...(a.show_positions ? ["Pos."] : []), "Avg.", "High", "Low"]} />
              {s.subjects.map((x) => (
                <Row key={x.code} widths={w} left={textCols} cells={[
                  x.subject, ...x.scores.map((v) => fmtScore(v)), fmtScore(x.total), x.grade, x.remark,
                  ...(a.show_positions ? [ordinal(x.position)] : []), fmtScore(x.class_average, 2), fmtScore(x.highest), fmtScore(x.lowest),
                ]} />
              ))}
            </View>
            <View style={[st.summary, { borderTopColor: brand.accent }]}>
              {([
                ["Subjects", String(s.summary.subjects_taken ?? "—")], ["Total score", fmtScore(s.summary.total)],
                ["Average", `${fmtScore(s.summary.average, 2)}${s.summary.grade ? ` (${s.summary.grade})` : ""}`],
                ...(a.show_positions ? [["Position in class", `${ordinal(s.summary.position)} of ${s.summary.class_size}`]] : []),
              ] as [string, string][]).map(([l, v]) => (
                <View key={l} style={st.sumBox}><Text style={st.sumVal}>{v}</Text><Text style={st.label}>{l}</Text></View>
              ))}
            </View>
          </>
        ) : null}

        {a.uses_skills && s.skills.length ? (
          <View style={{ marginBottom: 8 }}>
            <Text style={[st.bold, { fontSize: 10, marginBottom: 4 }]}>Learning and development</Text>
            {domains.map((d) => (
              <View key={d} style={st.table}>
                <Row header widths={[75, 25]} cells={[d, "Rating"]} />
                {s.skills.filter((x) => x.domain === d).map((x) => <Row key={x.skill} widths={[75, 25]} cells={[x.skill, SKILL_LABELS[x.rating] ?? x.rating]} />)}
              </View>
            ))}
          </View>
        ) : null}

        {s.traits.length ? (
          <View style={st.two}>
            {[["Behaviour", "affective"], ["Skills and activities", "psychomotor"]].map(([title, kind]) => (
              <View key={kind} style={[st.half, st.table]}>
                <Row header widths={[60, 40]} cells={[title, "Rating"]} />
                {traits(kind).map((t) => <Row key={t.name} widths={[60, 40]} cells={[t.name, `${t.rating} ${TRAIT_SCALE[t.rating] ?? ""}`]} />)}
              </View>
            ))}
          </View>
        ) : null}

        <View style={st.two} wrap={false}>
          <View style={st.comment}><Text style={st.bold}>Class teacher{s.class.class_teacher ? ` (${s.class.class_teacher})` : ""}</Text><Text>{s.comments.class_teacher || "—"}</Text></View>
          <View style={st.comment}><Text style={st.bold}>Principal</Text><Text>{s.comments.principal || "—"}</Text></View>
        </View>

        <Text style={st.foot}>
          {a.uses_scores
            ? `Grading (${a.grading}): ${a.grade_bands.map((b) => `${b.grade} ${Number(b.min_score)}+${b.remark ? ` ${b.remark}` : ""}`).join(" · ")}.`
            : "Ratings: Not yet, Emerging, Developing, Secure."}
          {" "}Behaviour ratings: 5 Excellent to 1 Poor.{s.approved_by ? ` Approved by ${s.approved_by}.` : ""}
        </Text>
      </Page>
  );
}

export async function reportPdf(s: Snapshot, brand: PdfBrand = DEFAULT_PDF_BRAND): Promise<Buffer> {
  return renderToBuffer(
    <Document title={`${s.student.name} – ${s.term.name} ${s.term.session}`} author={s.school.name}>
      <ReportPage s={s} brand={brand} />
    </Document>,
  );
}

/** Several report cards in one PDF, each starting on a new page, ready to print for a class. */
export async function reportsPdf(cards: Snapshot[], title: string, brand: PdfBrand = DEFAULT_PDF_BRAND): Promise<Buffer> {
  return renderToBuffer(
    <Document title={title} author={cards[0]?.school.name ?? "Termly"}>
      {cards.map((s) => <ReportPage key={s.student.id} s={s} brand={brand} />)}
    </Document>,
  );
}
