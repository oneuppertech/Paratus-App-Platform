import { PERMISSIONS, type Permission } from "@/domain/permissions";
import { audit, type Actor } from "../audit";
import { hashPassword } from "../crypto";
import { db, isUniqueViolation, withTx } from "../db";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { requestPasswordReset } from "./auth";

/** Stops a user administrator from creating someone more powerful than themselves. */
async function assertMayGrant(actor: Actor, roleIds: string[]): Promise<void> {
  const top = await db.role.findUnique({ where: { key: "SUPER_ADMIN" } });
  if (!top || !roleIds.includes(top.id) || actor.id === null) return;
  if (!(await db.userRole.count({ where: { userId: actor.id, roleId: top.id } }))) throw forbidden("Only a Super Administrator can grant that role.");
}

/** New staff set their own password from an emailed link; nobody ever knows someone else's. */
export async function createStaff(actor: Actor, i: { fullName: string; email: string; roleIds: string[] }): Promise<void> {
  if (!i.roleIds.length) throw badRequest("Choose at least one role.", { roleIds: "Choose a role" });
  await assertMayGrant(actor, i.roleIds);
  const passwordHash = await hashPassword(crypto.randomUUID() + crypto.randomUUID());
  try {
    await withTx(async (tx) => {
      const u = await tx.user.create({ data: { kind: "STAFF", email: i.email, fullName: i.fullName, passwordHash, roles: { create: i.roleIds.map((roleId) => ({ roleId })) } } });
      await audit(tx, actor, "staff.created", "user", u.id, { roles: i.roleIds.length });
    });
  } catch (e) {
    throw isUniqueViolation(e) ? conflict("Someone already uses that email address.") : e;
  }
  await requestPasswordReset(i.email);
}
export async function updateStaff(actor: Actor & { id: string }, id: string, i: { status?: "ACTIVE" | "DISABLED"; roleIds?: string[]; resetMfa?: boolean }): Promise<void> {
  if (id === actor.id) throw forbidden("You cannot change your own access.");
  if (i.roleIds) await assertMayGrant(actor, i.roleIds);
  await withTx(async (tx) => {
    const u = await tx.user.findUnique({ where: { id }, include: { roles: { include: { role: true } } } });
    if (!u || u.kind !== "STAFF") throw notFound("That staff member");
    if (i.roleIds) {
      if (!i.roleIds.length) throw badRequest("Choose at least one role.", { roleIds: "Choose a role" });
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.userRole.createMany({ data: i.roleIds.map((roleId) => ({ userId: id, roleId })) });
    }
    await tx.user.update({ where: { id }, data: { status: i.status, ...(i.resetMfa ? { totpSecretEnc: null, mfaEnabled: false, totpLastStep: 0 } : {}) } });
    // Access changes apply straight away.
    await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(tx, actor, "staff.updated", "user", id, { status: i.status ?? null, rolesChanged: Boolean(i.roleIds), mfaReset: Boolean(i.resetMfa) });
  });
}
export async function setRolePermissions(actor: Actor & { id: string }, roleId: string, permissions: Permission[]): Promise<void> {
  if (permissions.some((p) => !(p in PERMISSIONS))) throw badRequest("Unknown permission.");
  await withTx(async (tx) => {
    const role = await tx.role.findUnique({ where: { id: roleId }, include: { permissions: true, users: true } });
    if (!role) throw notFound("That role");
    if (role.key === "SUPER_ADMIN") throw forbidden("The Super Administrator role cannot be edited.");
    if (role.users.some((u) => u.userId === actor.id)) throw forbidden("You cannot change a role you hold.");
    const before = role.permissions.map((p) => p.permission);
    await tx.rolePermission.deleteMany({ where: { roleId } });
    await tx.rolePermission.createMany({ data: permissions.map((permission) => ({ roleId, permission })) });
    await audit(tx, actor, "role.permissions_changed", "role", roleId, { role: role.key, added: permissions.filter((p) => !before.includes(p)), removed: before.filter((p) => !permissions.includes(p as Permission)) });
  });
}
export async function allRoles() {
  return db.role.findMany({ include: { permissions: true, authorities: true, _count: { select: { users: true } } }, orderBy: { name: "asc" } });
}
