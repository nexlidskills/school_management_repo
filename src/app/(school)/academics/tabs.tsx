import { Tabs } from "@/components/ui";

export function AcademicsTabs({ current }: { current: string }) {
  return (
    <Tabs current={current} items={[
      { href: "/academics", label: "Sessions and terms" },
      { href: "/academics/classes", label: "Classes and arms" },
      { href: "/academics/subjects", label: "Subjects" },
      { href: "/academics/teachers", label: "Teacher assignments" },
    ]} />
  );
}
