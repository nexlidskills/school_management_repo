import type { Metadata } from "next";
import { asc, eq } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { memberships, users } from "@/lib/db/schema";
import { ROLE_LABELS, type SchoolRole } from "@/lib/permissions";
import { formatPhone } from "@/lib/identifiers";
import { Chip, PageHeader, Section, formatDateTime } from "@/components/ui";
import { setMembershipStatus } from "@/app/actions/school";
import { AddUserForm, ResetPasswordButton } from "./forms";

export const metadata: Metadata = { title: "Users and roles" };

const ORDER: SchoolRole[] = ["school_admin", "bursar", "teacher", "parent"];

export default async function UsersPage() {
  const me = await requireSchoolUser("users.manage");
  const rows = await withContext(contextOf(me), (tx) =>
    tx.select({
      membershipId: memberships.id, role: memberships.role, title: memberships.title, status: memberships.status,
      userId: users.id, name: users.fullName, email: users.email, phone: users.phone, lastLogin: users.lastLoginAt,
      mustChange: users.mustChangePassword,
    })
      .from(memberships).innerJoin(users, eq(users.id, memberships.userId))
      .orderBy(asc(users.fullName)),
  );

  return (
    <>
      <PageHeader title="Users and roles"
        intro="Everyone who can sign in to your school. Each person sees only what their role allows; the server enforces it." />
      <Section title="Add a person">
        <AddUserForm />
      </Section>
      {ORDER.map((role) => {
        const list = rows.filter((r) => r.role === role);
        return (
          <Section key={role} title={`${ROLE_LABELS[role]}s`} aside={<span className="text-sm text-muted">{list.length}</span>}>
            {list.length === 0 ? <p className="text-muted">Nobody yet.</p> : (
              <div className="tbl-wrap max-w-full overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Name</th><th>Signs in with</th><th>Last sign-in</th><th>Status</th><th /></tr></thead>
                  <tbody>
                    {list.map((r) => (
                      <tr key={r.membershipId}>
                        <td><b>{r.name}</b>{r.title ? <><br /><span className="text-sm text-muted">{r.title}</span></> : null}</td>
                        <td className="text-sm">{[r.email, formatPhone(r.phone)].filter(Boolean).join(" · ")}</td>
                        <td className="text-sm">{r.mustChange ? <span className="chip chip-wait">Not signed in yet</span> : formatDateTime(r.lastLogin)}</td>
                        <td><Chip value={r.status} label={r.status === "active" ? "Active" : "No access"} /></td>
                        <td className="whitespace-nowrap text-right">
                          {r.membershipId !== me.membership.id ? (
                            <div className="flex flex-wrap justify-end gap-2">
                              <ResetPasswordButton userId={r.userId} />
                              <form action={setMembershipStatus}>
                                <input type="hidden" name="membershipId" value={r.membershipId} />
                                <input type="hidden" name="status" value={r.status === "active" ? "disabled" : "active"} />
                                <button className={`btn btn-sm ${r.status === "active" ? "btn-danger" : "btn-ghost"}`}>
                                  {r.status === "active" ? "Remove access" : "Restore access"}
                                </button>
                              </form>
                            </div>
                          ) : <span className="text-sm text-muted">You</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        );
      })}
    </>
  );
}
