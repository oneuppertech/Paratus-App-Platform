import { redirect } from "next/navigation";
import { adminNav } from "@/lib/admin-nav";
import { requireAdmin } from "@/server/page";

/** Each role lands on the first area it can use. */
export default async function Admin() {
  redirect(adminNav((await requireAdmin()).permissions)[0]?.items[0]?.href ?? "/admin/no-access");
}
