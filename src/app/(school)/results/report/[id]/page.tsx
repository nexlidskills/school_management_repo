import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { reportCardVersion } from "@/lib/results";
import { Notice, formatDateTime } from "@/components/ui";
import { BackLink } from "../../tabs";
import { ReportCard } from "../report-card";
import { brandFor } from "@/lib/branding";

export const metadata: Metadata = { title: "Report card" };

/**
 * A published report card. Row-Level Security decides who may open it:
 * administrators, the class teacher, and the student's own parents (only
 * while it is not withdrawn). Bursars and other parents get "not found".
 */
export default async function ReportPage({ params, searchParams }: PageProps<"/results/report/[id]">) {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "scores.enter") && !roleCan(me.membership.role, "children.view")) redirect("/dashboard");
  await requireFeature(me, "results");
  const id = parseId((await params).id);
  if (!id) notFound();
  const sp = await searchParams;
  const asked = parseId(sp.v);

  const card = await withContext(contextOf(me), (tx) => reportCardVersion(tx, id, asked));
  if (!card) notFound();
  const s = card.snapshot;
  const isParent = me.membership.role === "parent";
  const brand = await brandFor(me.userId, me.membership.schoolId);
  const q = card.version === card.latest_version ? "" : `?v=${card.version}`;

  return (
    <>
      <div className="no-print">
        <BackLink href={isParent ? "/dashboard" : `/students/${s.student.id}`}>{isParent ? "Home" : s.student.name}</BackLink>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h1 className="flex-1 text-[clamp(22px,3vw,30px)]">Report card: {s.student.name}</h1>
          <a href={`/results/report/${card.card_id}/pdf${q}`} target="_blank" rel="noopener" className="btn btn-sm">Print</a>
          <a href={`/results/report/${card.card_id}/pdf${q ? `${q}&` : "?"}download=1`} className="btn btn-ghost btn-sm">Download PDF</a>
        </div>
        {card.withdrawn ? <Notice tone="warn">These results have been reopened. Parents cannot see this report card until it is published again.</Notice> : null}
        {card.version !== card.latest_version ? <Notice tone="warn">This is an earlier version (version {card.version}). The current version is {card.latest_version}.</Notice> : null}
        <p className="mb-3 text-sm text-muted">
          Published {formatDateTime(card.published_at)}{card.published_by ? ` by ${card.published_by}` : ""}
          {card.versions.length > 1 && !isParent ? (
            <> · Versions: {card.versions.map((v, i) => (
              <span key={v}>{i ? ", " : ""}{v === card.version ? <b>{v}</b> : <Link href={`/results/report/${card.card_id}${v === card.latest_version ? "" : `?v=${v}`}`} className="text-teal underline">{v}</Link>}</span>
            ))}</>
          ) : null}
        </p>
      </div>
      <ReportCard s={s} logoUrl={brand.logoVersion ? `/school-logo?v=${brand.logoVersion}` : null} />
    </>
  );
}
