import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";

export default async function Home() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  if (me.mustChangePassword) redirect("/account/password");
  redirect(me.membership ? "/dashboard" : me.isPlatformAdmin ? "/platform" : "/select-school");
}
