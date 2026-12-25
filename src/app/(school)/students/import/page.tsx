import type { Metadata } from "next";
import Link from "next/link";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { hasFeature, requireFeature } from "@/lib/guards";
import { arms as loadArms, currentSession } from "@/lib/academics-data";
import { aiConfigured } from "@/lib/ai/client";
import { Notice, PageHeader } from "@/components/ui";
import { ImportTool } from "./import-tool";

export const metadata: Metadata = { title: "Import students" };
// Reading a photo with the AI can take up to a minute or two.
export const maxDuration = 120;

export default async function ImportStudentsPage() {
  const me = await requireSchoolUser("students.manage");
  await requireFeature(me, "academics");
  const data = await withContext(contextOf(me), async (tx) => {
    const session = await currentSession(tx);
    const arms = await loadArms(tx, session?.id);
    return { session, arms };
  });
  const aiFeature = await hasFeature(me, "ai_assist");
  const ai = aiFeature && aiConfigured();

  return (
    <>
      <PageHeader title="Import students"
        intro={<>Bring in old class lists from {ai ? "Excel, CSV or photos of the register" : "Excel or CSV"}. You check and correct every row before anything is saved. <Link href="/students" className="text-teal underline">Back to students</Link></>} />
      {!data.session ? (
        <Notice tone="warn">Set the current term first (Classes and subjects → Sessions and terms). Students are imported into the current session.</Notice>
      ) : !data.arms.length ? (
        <Notice tone="warn">Create the classes first (Classes and subjects). Each imported student goes into a class.</Notice>
      ) : (
        <ImportTool
          arms={data.arms.map((a) => ({ id: a.id, label: a.label, students: a.students }))}
          session={data.session.name}
          ai={ai}
          aiNote={aiFeature && !ai ? "Reading photos uses the AI assistant, which is not connected yet. Please ask Termly support." : !aiFeature ? "Reading photos of registers needs the AI assistant add-on. Ask Termly to switch it on for your school." : null}
        />
      )}
    </>
  );
}
