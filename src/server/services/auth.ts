import type { Permission } from "@/domain/permissions";
import { audit, securityEvent, type Actor } from "../audit";
import { decrypt, encrypt, hashPassword, hashToken, newToken, newTotpSecret, verifyPassword, verifyTotp } from "../crypto";
import { db, withTx, type Tx } from "../db";
import { AppError, badRequest, unauthorised } from "../errors";
import { appLink, notify, sendSecretEmail } from "./notify";

export const CUSTOMER_SESSION_HOURS = 12;
export const STAFF_SESSION_HOURS = 8;
const CUSTOMER_IDLE_MIN = 30;
const STAFF_IDLE_MIN = 20;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

export interface ClientInfo { ip: string; userAgent: string; deviceId: string }
export interface SessionUser {
  sessionId: string; id: string; kind: "CUSTOMER" | "STAFF"; email: string; fullName: string; mfaPassed: boolean; mfaEnabled: boolean;
  customerId: string | null; permissions: Set<Permission>; roles: string[];
}
export const actorOf = (u: Pick<SessionUser, "id" | "fullName">, ip?: string): Actor => ({ id: u.id, label: u.fullName, ip });

export async function createSession(tx: Tx, userId: string, kind: "CUSTOMER" | "STAFF", c: ClientInfo): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + (kind === "STAFF" ? STAFF_SESSION_HOURS : CUSTOMER_SESSION_HOURS) * 3_600_000);
  await tx.session.create({ data: { userId, tokenHash: hashToken(token), ip: c.ip, userAgent: c.userAgent, deviceId: c.deviceId, expiresAt } });
  return { token, expiresAt };
}

export async function resolveSession(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  const s = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { include: { customer: { select: { id: true } }, roles: { include: { role: { include: { permissions: true } } } } } } },
  });
  if (!s || s.revokedAt || s.expiresAt < new Date() || s.user.status !== "ACTIVE") return null;
  const idle = (s.user.kind === "STAFF" ? STAFF_IDLE_MIN : CUSTOMER_IDLE_MIN) * 60_000;
  const quiet = Date.now() - s.lastSeenAt.getTime();
  if (quiet > idle) return null;
  if (quiet > 60_000) await db.session.updateMany({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
  return {
    sessionId: s.id, id: s.userId, kind: s.user.kind, email: s.user.email, fullName: s.user.fullName, mfaPassed: s.mfaPassed, mfaEnabled: s.user.mfaEnabled,
    customerId: s.user.customer?.id ?? null,
    permissions: new Set(s.user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission as Permission))),
    roles: s.user.roles.map((r) => r.role.key),
  };
}

let dummy: Promise<string> | undefined;
/** Same message and similar timing whether or not the account exists. */
export async function login(email: string, password: string, area: "CUSTOMER" | "STAFF", c: ClientInfo) {
  const failed = unauthorised("The email or password is not correct.");
  const user = await db.user.findUnique({ where: { email: email.toLowerCase() }, include: { customer: true } });
  const ok = await verifyPassword(password, user?.passwordHash ?? (await (dummy ??= hashPassword("timing-equaliser"))));
  if (!user || user.kind !== area || user.status === "DISABLED") {
    await securityEvent("LOGIN_FAILED", { ip: c.ip });
    throw failed;
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await securityEvent("LOGIN_WHILE_LOCKED", { userId: user.id, ip: c.ip });
    throw failed;
  }
  if (!ok) {
    const { failedLogins } = await db.user.update({ where: { id: user.id }, data: { failedLogins: { increment: 1 } } });
    const locked = failedLogins >= MAX_FAILURES;
    if (locked) await db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } });
    await securityEvent(locked ? "ACCOUNT_LOCKED" : "LOGIN_FAILED", { userId: user.id, ip: c.ip });
    throw failed;
  }
  return withTx(async (tx) => {
    const session = await createSession(tx, user.id, user.kind, c);
    await tx.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    const known = await tx.trustedDevice.findUnique({ where: { userId_deviceId: { userId: user.id, deviceId: c.deviceId } } });
    await tx.trustedDevice.upsert({ where: { userId_deviceId: { userId: user.id, deviceId: c.deviceId } }, create: { userId: user.id, deviceId: c.deviceId, userAgent: c.userAgent }, update: { lastSeenAt: new Date() } });
    if (!known && user.customer) await notify(tx, user.customer.id, "security.login", { when: new Date().toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }) });
    await audit(tx, { id: user.id, label: user.fullName, ip: c.ip }, "auth.login", "user", user.id, { newDevice: !known });
    return { ...session, mfa: user.kind === "STAFF" ? (user.mfaEnabled ? "REQUIRED" : "SETUP") : "NONE" } as const;
  });
}

/** Issues the secret for first-time MFA enrolment. Only possible until a code has been confirmed. */
export async function startMfaSetup(u: SessionUser): Promise<{ secret: string; uri: string }> {
  const user = await db.user.findUniqueOrThrow({ where: { id: u.id } });
  if (user.mfaEnabled) throw badRequest("Two-step verification is already set up.");
  const secret = user.totpSecretEnc ? decrypt(user.totpSecretEnc, "totp") : newTotpSecret();
  if (!user.totpSecretEnc) await db.user.update({ where: { id: u.id }, data: { totpSecretEnc: encrypt(secret, "totp") } });
  return { secret, uri: `otpauth://totp/Paratus:${encodeURIComponent(u.email)}?secret=${secret}&issuer=Paratus` };
}

export async function verifyMfa(u: SessionUser, code: string, c: ClientInfo): Promise<{ token: string; expiresAt: Date }> {
  const user = await db.user.findUniqueOrThrow({ where: { id: u.id } });
  const step = user.totpSecretEnc ? verifyTotp(decrypt(user.totpSecretEnc, "totp"), code, user.totpLastStep) : null;
  // The conditional update makes one code usable once even if submitted twice at the same instant.
  const claimed = step !== null && (await db.user.updateMany({ where: { id: u.id, totpLastStep: { lt: step } }, data: { totpLastStep: step, mfaEnabled: true } })).count === 1;
  if (!claimed) {
    await securityEvent("MFA_FAILED", { userId: u.id, ip: c.ip });
    throw badRequest("That code is not correct. Check your authenticator app and try again.");
  }
  // New token after privilege rises, so a pre-MFA token is worthless.
  return withTx(async (tx) => {
    await tx.session.update({ where: { id: u.sessionId }, data: { revokedAt: new Date() } });
    const s = await createSession(tx, u.id, "STAFF", c);
    await tx.session.update({ where: { tokenHash: hashToken(s.token) }, data: { mfaPassed: true } });
    await audit(tx, actorOf(u, c.ip), "auth.mfa_passed", "user", u.id);
    return s;
  });
}

export async function requestPasswordReset(email: string): Promise<void> {
  const user = await db.user.findUnique({ where: { email: email.toLowerCase() }, include: { customer: true } });
  if (!user || user.status !== "ACTIVE") return;
  const token = newToken();
  await db.authToken.updateMany({ where: { userId: user.id, type: "PASSWORD_RESET", usedAt: null }, data: { usedAt: new Date() } });
  await db.authToken.create({ data: { type: "PASSWORD_RESET", userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 30 * 60_000) } });
  await sendSecretEmail(user.email, "security.reset", { name: user.fullName.split(" ")[0], link: appLink(`/reset-password?token=${token}`) }, user.customer?.id);
}

/** Atomically spends a single-use token. */
export async function consumeToken(tx: Tx, token: string, type: string) {
  const row = await tx.authToken.findUnique({ where: { tokenHash: hashToken(token) } });
  const invalid = new AppError(400, "LINK_INVALID", "This link has expired or has already been used. Please request a new one.");
  if (!row || row.type !== type || row.usedAt || row.expiresAt < new Date()) throw invalid;
  const spent = await tx.authToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (spent.count !== 1) throw invalid;
  return row;
}

const COMMON = ["password", "paratus", "12345678", "qwerty", "nigeria", "letmein", "welcome", "iloveyou"];
/** Local screening. Connect a breached-password range API here when one is contracted. */
export function assertStrongPassword(password: string, personal: string[] = []): void {
  const lower = password.toLowerCase();
  if (COMMON.some((c) => lower.includes(c)) || personal.some((p) => p.length >= 3 && lower.includes(p.toLowerCase())))
    throw badRequest("Please choose a different password.", { password: "Avoid common words and your own name or email." });
}

export async function resetPassword(token: string, password: string, c: ClientInfo): Promise<void> {
  const passwordHash = await hashPassword(password);
  await withTx(async (tx) => {
    const row = await consumeToken(tx, token, "PASSWORD_RESET");
    const user = await tx.user.findUniqueOrThrow({ where: { id: row.userId! }, include: { customer: true } });
    assertStrongPassword(password, [...user.fullName.split(" "), user.email.split("@")[0]]);
    await tx.user.update({ where: { id: user.id }, data: { passwordHash, failedLogins: 0, lockedUntil: null } });
    await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (user.customer) await notify(tx, user.customer.id, "security.password");
    await audit(tx, { id: user.id, label: user.fullName, ip: c.ip }, "auth.password_reset", "user", user.id);
  });
}

export async function changePassword(u: SessionUser, current: string, password: string, c: ClientInfo): Promise<void> {
  const user = await db.user.findUniqueOrThrow({ where: { id: u.id } });
  if (!(await verifyPassword(current, user.passwordHash))) {
    await securityEvent("PASSWORD_CHANGE_FAILED", { userId: u.id, ip: c.ip });
    throw badRequest("Your current password is not correct.", { currentPassword: "Not correct" });
  }
  assertStrongPassword(password, [...user.fullName.split(" "), user.email.split("@")[0]]);
  const passwordHash = await hashPassword(password);
  await withTx(async (tx) => {
    await tx.user.update({ where: { id: u.id }, data: { passwordHash } });
    await tx.session.updateMany({ where: { userId: u.id, revokedAt: null, id: { not: u.sessionId } }, data: { revokedAt: new Date() } });
    if (u.customerId) await notify(tx, u.customerId, "security.password");
    await audit(tx, actorOf(u, c.ip), "auth.password_changed", "user", u.id);
  });
}
