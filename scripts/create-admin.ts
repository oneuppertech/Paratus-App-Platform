import { SYSTEM } from "../src/server/audit";
import { db } from "../src/server/db";
import { createStaff } from "../src/server/services/staff";

/** Creates the first Super Administrator, who receives an emailed link to choose a password. Usage: npm run admin:create -- "Full Name" email */
async function main() {
  const [fullName, email] = process.argv.slice(2);
  if (!fullName || !email?.includes("@")) throw new Error('Usage: npm run admin:create -- "Full Name" name@company.com');
  const role = await db.role.findUniqueOrThrow({ where: { key: "SUPER_ADMIN" } });
  if (await db.userRole.count({ where: { roleId: role.id } })) throw new Error("A Super Administrator already exists. Ask them to add new staff at /admin/users.");
  await createStaff({ ...SYSTEM, label: "Command line setup" }, { fullName, email: email.toLowerCase(), roleIds: [role.id] });
  console.log("Created. A password link has been emailed.");
}
void main().then(() => process.exit(0), (e) => { console.error((e as Error).message); process.exit(1); });
