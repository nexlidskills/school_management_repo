import { requireSchoolUser, getSchoolFeatures, contextOf } from "@/lib/auth/session";
import { pool, withContext } from "@/lib/db";
import { unreadCount } from "@/lib/messaging";
import { MODULES, canUseModule, moduleHref } from "@/lib/features";
import { ROLE_LABELS, roleCan } from "@/lib/permissions";
import { Shell } from "@/components/shell";
import { brandFor } from "@/lib/branding";
import { brandCss } from "@/lib/branding-colors";
import type { NavItem } from "@/components/nav-links";

export default async function SchoolLayout({ children }: LayoutProps<"/">) {
  const me = await requireSchoolUser();
  const role = me.membership.role;
  const features = await getSchoolFeatures(me.membership.schoolId);
  const many = (await pool.query("select count(*)::int n from app.auth_user_memberships($1)", [me.userId])).rows[0].n > 1;

  // Unread announcements, shown as a count next to the menu item.
  const unread = features.has("messaging") && roleCan(role, "announcements.view")
    ? await withContext(contextOf(me), (tx) => unreadCount(tx)) : 0;

  const nav: NavItem[] = [{ href: "/dashboard", label: role === "parent" ? "Home" : "Dashboard" }];
  for (const m of MODULES) {
    if (!canUseModule(m, (p) => roleCan(role, p))) continue;
    if (m.feature && !features.has(m.feature)) continue; // switched off for this school
    nav.push({ href: moduleHref(m), label: m.label, muted: !m.href, badge: m.slug === "announcements" ? unread : undefined });
  }
  if (roleCan(role, "users.manage")) nav.push({ href: "/settings/users", label: "Users and roles" });
  if (roleCan(role, "school.edit")) nav.push({ href: "/settings/school", label: "School settings" });
  if (roleCan(role, "audit.view")) nav.push({ href: "/activity", label: "Activity log" });
  nav.push({ href: "/help", label: "Help" });

  const brand = await brandFor(me.userId, me.membership.schoolId);

  return (
    <Shell
      school={{ name: me.membership.schoolName, logoUrl: brand.logoVersion ? `/school-logo?v=${brand.logoVersion}` : null }}
      brandCss={brandCss(brand.color)}
      brandSub={me.membership.schoolName}
      nav={nav}
      userName={me.fullName}
      userRole={me.membership.title || ROLE_LABELS[role]}
      contextLabel={me.membership.schoolName}
      switchHref={many || me.isPlatformAdmin ? "/select-school" : undefined}
    >
      {children}
    </Shell>
  );
}
