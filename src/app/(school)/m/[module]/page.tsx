import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireSchoolUser, getSchoolFeatures } from "@/lib/auth/session";
import { canUseModule, moduleBySlug } from "@/lib/features";
import { roleCan } from "@/lib/permissions";
import { Notice, PageHeader } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/m/[module]">): Promise<Metadata> {
  const m = moduleBySlug((await params).module);
  return { title: m?.label ?? "Not found" };
}

export default async function ModulePage({ params }: PageProps<"/m/[module]">) {
  const m = moduleBySlug((await params).module);
  if (!m) notFound();
  const me = await requireSchoolUser();
  if (!canUseModule(m, (p) => roleCan(me.membership.role, p))) redirect("/dashboard?denied=1");
  const features = await getSchoolFeatures(me.membership.schoolId);
  const included = !m.feature || features.has(m.feature);

  return (
    <>
      <PageHeader title={m.label} intro={m.blurb} />
      {included ? (
        <Notice>This module is part of development phase {m.phase} and is not built yet.</Notice>
      ) : (
        <Notice tone="warn">This feature is not included in your school&apos;s plan. Contact the Termly team to add it.</Notice>
      )}
    </>
  );
}
