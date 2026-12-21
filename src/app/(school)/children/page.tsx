import type { Metadata } from "next";
import Link from "next/link";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { studentName } from "@/lib/school";
import { Empty, PageHeader, Section } from "@/components/ui";
import { myChildren, parentUser } from "./ui";

export const metadata: Metadata = { title: "My children" };

export default async function ChildrenPage() {
  const { me } = await parentUser();
  const children = await withContext(contextOf(me), (tx) => myChildren(tx));

  return (
    <>
      <PageHeader title="My children" intro={`Your children at ${me.membership.schoolName}. Open a child to see their attendance, report cards and fees.`} />
      <Section title={`${children.length} ${children.length === 1 ? "child" : "children"}`}>
        {children.length ? (
          <ul className="grid gap-3 sm:grid-cols-2">
            {children.map((c) => (
              <li key={c.id}>
                <Link href={`/children/${c.id}`} className="block rounded-lg border border-rule bg-white p-4 hover:border-teal">
                  <b className="text-lg">{studentName(c)}</b>
                  <span className="block text-sm">{c.arm ?? (c.status === "active" ? "Not in a class yet" : `Left the school (${c.status})`)}</span>
                  <span className="block text-sm text-muted">{c.admission_no}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <Empty>No children are linked to your account at this school yet. Please contact the school.</Empty>}
      </Section>
    </>
  );
}
