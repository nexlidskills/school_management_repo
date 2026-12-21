import type { Metadata } from "next";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { topicsFor } from "@/lib/help";
import { PageHeader } from "@/components/ui";
import { HelpGuide } from "@/components/help-guide";

export const metadata: Metadata = { title: "Help" };

export default async function PlatformHelp() {
  await requirePlatformAdmin();
  return (
    <>
      <PageHeader title="Help" intro="How to run Termly as a platform administrator." />
      <HelpGuide topics={topicsFor("platform", new Set())} />
    </>
  );
}
