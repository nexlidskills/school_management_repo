import { pool } from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { Shell } from "@/components/shell";

export default async function PlatformLayout({ children }: LayoutProps<"/platform">) {
  const me = await requirePlatformAdmin();
  const many = (await pool.query("select count(*)::int n from app.auth_user_memberships($1)", [me.userId])).rows[0].n > 0;
  return (
    <Shell
      brandSub="Platform administration"
      nav={[
        { href: "/platform", label: "Schools" },
        { href: "/platform/schools/new", label: "Add a school" },
        { href: "/platform/activity", label: "Platform activity" },
        { href: "/platform/help", label: "Help" },
      ]}
      userName={me.fullName}
      userRole="Platform administrator"
      contextLabel="All schools"
      switchHref={many ? "/select-school" : undefined}
    >
      {children}
    </Shell>
  );
}
