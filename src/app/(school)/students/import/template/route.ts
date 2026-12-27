import { importAccess } from "@/lib/import/access";

/** An empty list with the headings Termly recognises. */
export async function GET() {
  if (!(await importAccess())) return new Response(null, { status: 404 });
  const csv = [
    "Surname,First name,Other names,Gender,Date of birth,Class,Admission no,Parent name,Parent phone,Parent email",
  ].join("\r\n") + "\r\n";
  return new Response("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="termly-students-template.csv"',
      "Cache-Control": "no-store",
    },
  });
}
