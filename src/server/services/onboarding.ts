import type { z } from "zod";
import type { Customer } from "@/generated/prisma/client";
import type { OnboardingStage, VerificationOutcome } from "@/generated/prisma/enums";
import { DEFAULT_POLICY } from "@/domain/config";
import { ageOn, fromDbDate, lagosToday, toDbDate } from "@/domain/dates";
import { accountNameMatches, matchIdentity } from "@/domain/identity";
import { maskEmail } from "@/domain/phone";
import { canWorkOn, ONBOARDING_STAGES, stageIndex } from "@/domain/state-machine";
import { analyseStatement, type StatementLine } from "@/domain/statement";
import { newRef } from "@/lib/ref";
import type * as schemas from "@/lib/schemas";
import { audit, type Actor } from "../audit";
import { blindIndex, decrypt, encrypt, hashPassword, hashToken, newOtp, newToken, safeEqual } from "../crypto";
import { db, isUniqueViolation, json, lockCustomer, withTx, type Tx } from "../db";
import { AppError, badRequest, conflict, forbidden, tooMany, unavailable } from "../errors";
import { hit } from "../ratelimit";
import { call, ProviderError, type IdentityResponse, type SandboxHint } from "../integrations";
import { getPolicy, getSetting } from "../settings";
import { assertStrongPassword, consumeToken, createSession, type ClientInfo } from "./auth";
import { screenCustomer } from "./compliance";
import { appLink, notify, sendSecretEmail } from "./notify";
import { checkDevice, raiseAlert } from "./risk";

export const MESSAGES = {
  bvnMismatch: "One or two of the details provided do not match the information on the BVN repository. For security reasons, we are unable to specify the exact information affected. Please review your details and try again.",
  ninMismatch: "We are unable to confirm that your National Identification Number matches your verified identity. Please review your information and try again.",
  outage: "We are currently unable to complete your identity verification. Please try again shortly.",
  locked: "For your security, identity checks are paused for a while after several unsuccessful attempts. Please try again later or contact support.",
  otpInvalid: "That code is not correct or has expired. Please check it or request a new one.",
  account: "We could not confirm that this account belongs to you. Please check the details or use an account in your own name.",
} as const;

type In<T extends z.ZodType> = z.output<T>;
const actor = (c: Customer, ip?: string): Actor => ({ id: c.userId ?? c.id, label: `Customer ${c.reference}`, ip });

function assertStage(c: Customer, stage: OnboardingStage): void {
  if (!canWorkOn(c.onboardingStage, stage)) throw conflict("This step is not available right now. Please continue from your current step.", "STAGE_NOT_AVAILABLE");
}
/** Moves forward only, and only from the stage just completed. Revisiting an earlier section never moves you back. */
async function advance(tx: Tx, c: Customer, done: OnboardingStage, data: Record<string, unknown> = {}): Promise<OnboardingStage> {
  const next = c.onboardingStage === done ? ONBOARDING_STAGES[stageIndex(done) + 1] : c.onboardingStage;
  const updated = await tx.customer.updateMany({ where: { id: c.id, onboardingStage: c.onboardingStage }, data: { ...data, onboardingStage: next } });
  if (updated.count !== 1) throw conflict("Your application changed in another window. Please refresh and try again.");
  return next;
}
export async function newOnboardingSession(tx: Tx, customerId: string, client: ClientInfo): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + (await getSetting("onboarding")).sessionHours * 3_600_000);
  await tx.onboardingSession.create({ data: { customerId, tokenHash: hashToken(token), ip: client.ip, userAgent: client.userAgent, expiresAt } });
  return { token, expiresAt };
}
export async function resolveOnboarding(token: string | undefined): Promise<Customer | null> {
  if (!token) return null;
  const s = await db.onboardingSession.findUnique({ where: { tokenHash: hashToken(token) }, include: { customer: true } });
  // Once a password exists, only a signed-in session may continue.
  return s && !s.revokedAt && s.expiresAt > new Date() && !s.customer.userId ? s.customer : null;
}
export async function recordConsent(tx: Tx, customerId: string, types: string[], client: Pick<ClientInfo, "ip" | "userAgent">): Promise<void> {
  for (const type of types) {
    const v = await tx.consentVersion.findFirst({ where: { type }, orderBy: { effectiveFrom: "desc" } });
    await tx.consent.create({ data: { customerId, type, version: v?.version ?? "1.0", granted: true, ip: client.ip, userAgent: client.userAgent } });
  }
}

// ── Stage 1: personal information ──

export async function savePersonalInformation(existing: Customer | null, i: In<typeof schemas.personalInformation>, client: ClientInfo, calculationId?: string) {
  const settings = await getSetting("onboarding");
  for (const f of ["firstName", "middleName", "lastName"] as const) if (i[f].length < settings.minNameLength) throw badRequest("Please check your name.", { [f]: `Use at least ${settings.minNameLength} letters` });
  const { config: policy } = await getPolicy();
  if (ageOn(i.dateOfBirth, lagosToday()) < Math.max(policy.minAge, DEFAULT_POLICY.minAge)) throw badRequest("You do not meet the minimum age for a Paratus loan.", { dateOfBirth: `You must be ${policy.minAge} or older` });
  const data = {
    firstName: i.firstName, middleName: i.middleName, lastName: i.lastName, dateOfBirth: toDbDate(i.dateOfBirth), phone: i.phone, email: i.email ?? null,
    bvnEnc: encrypt(i.bvn, "bvn"), bvnHash: blindIndex(i.bvn, "bvn"), bvnLast4: i.bvn.slice(-4),
    ninEnc: encrypt(i.nin, "nin"), ninHash: blindIndex(i.nin, "nin"), ninLast4: i.nin.slice(-4),
    // Any edit restarts verification, so a verified result can never describe different details.
    onboardingStage: "BVN_VERIFICATION" as const, kycStatus: "PENDING" as const, verifiedBvnHash: null, verifiedNinHash: null, registeredPhoneEnc: null, registeredPhoneLast4: null,
  };
  if (existing && stageIndex(existing.onboardingStage) > stageIndex("NIN_VERIFICATION")) throw conflict("Your identity has already been verified and cannot be changed here.", "STAGE_NOT_AVAILABLE");
  return withTx(async (tx) => {
    const c = existing
      ? await tx.customer.update({ where: { id: existing.id }, data })
      : await tx.customer.create({ data: { ...data, reference: newRef("PTC"), registrationIp: client.ip, deviceId: client.deviceId, calculationId } });
    const session = existing ? null : await newOnboardingSession(tx, c.id, client);
    await recordConsent(tx, c.id, ["IDENTITY_VERIFICATION", "PRIVACY_NOTICE"], client);
    if (!existing) {
      await notify(tx, c.id, "registration.started", { reference: c.reference });
      await checkDevice(tx, c.id, client.deviceId);
    }
    await audit(tx, actor(c, client.ip), existing ? "onboarding.personal_updated" : "onboarding.started", "customer", c.id);
    return { customer: c, session };
  });
}

// ── Stages 2 and 3: BVN and NIN ──

const COUNTED: VerificationOutcome[] = ["MISMATCH", "NOT_FOUND", "DUPLICATE", "SUSPECTED_FRAUD"];

/** Counts failures against the ID number, not just this session, so starting again does not reset the limit. */
async function assertNotLocked(c: Customer, kind: "BVN" | "NIN"): Promise<void> {
  const s = await getSetting("identity");
  const failures = await db.identityVerification.count({
    where: { kind, outcome: { in: COUNTED }, createdAt: { gt: new Date(Date.now() - s.lockoutMinutes * 60_000) }, customer: { OR: [{ id: c.id }, kind === "BVN" ? { bvnHash: c.bvnHash } : { ninHash: c.ninHash }] } },
  });
  if (failures >= s.maxAttempts) {
    if (failures === s.maxAttempts) await withTx((tx) => raiseAlert(tx, c.id, "repeatedMismatch", { kind }));
    throw new AppError(429, "VERIFICATION_LOCKED", MESSAGES.locked);
  }
}
const hint = (c: Customer): SandboxHint => ({ firstName: c.firstName, middleName: c.middleName, lastName: c.lastName, dateOfBirth: fromDbDate(c.dateOfBirth), phone: c.phone });
const OUTAGE: Record<string, VerificationOutcome> = { TIMEOUT: "PROVIDER_TIMEOUT", UNAVAILABLE: "PROVIDER_UNAVAILABLE" };

export async function verifyIdentity(c: Customer, kind: "BVN" | "NIN", ip: string): Promise<{ stage: OnboardingStage }> {
  const stage = kind === "BVN" ? "BVN_VERIFICATION" : "NIN_VERIFICATION";
  if (c.onboardingStage !== stage) throw conflict("This step is not available right now. Please continue from your current step.", "STAGE_NOT_AVAILABLE");
  await assertNotLocked(c, kind);
  // Serialises double clicks so that one attempt is one provider charge.
  if (!(await hit(`verify:${kind}:${c.id}`, 1, 2))) throw tooMany("Your check is already running. Please wait a moment.");
  const consent = await db.consent.findFirst({ where: { customerId: c.id, type: "IDENTITY_VERIFICATION", withdrawnAt: null }, orderBy: { createdAt: "desc" } });
  if (!consent) throw badRequest("Please give your consent to the identity check first.");

  const q = { idNumber: decrypt(kind === "BVN" ? c.bvnEnc! : c.ninEnc!, kind.toLowerCase()), consentReference: consent.id, sandbox: hint(c) };
  const provider = kind === "BVN" ? "bvn" : "nin";
  let r: IdentityResponse;
  try {
    r = await call("identity", provider, (p) => (kind === "BVN" ? p.verifyBvn(q) : p.verifyNin(q)));
  } catch (e) {
    const outcome = (e instanceof ProviderError && OUTAGE[e.kind]) || "PROVIDER_ERROR";
    await db.identityVerification.create({ data: { customerId: c.id, kind, provider, outcome } });
    throw unavailable(MESSAGES.outage);
  }

  const rules = await getSetting("identity");
  const claimed = hint(c) as Required<SandboxHint>;
  const match = r.found && r.firstName && r.lastName
    ? matchIdentity(claimed, { firstName: r.firstName, lastName: r.lastName, dateOfBirth: r.dateOfBirth, middleName: kind === "BVN" ? r.middleName : null, phone: kind === "BVN" ? r.phone : null }, rules)
    : null;

  return withTx(async (tx) => {
    const hash = kind === "BVN" ? c.bvnHash! : c.ninHash!;
    const holder = await tx.customer.findFirst({ where: { ...(kind === "BVN" ? { verifiedBvnHash: hash } : { verifiedNinHash: hash }), id: { not: c.id } } });
    let outcome: VerificationOutcome = !r.found ? "NOT_FOUND" : r.watchlisted ? "SUSPECTED_FRAUD" : !match?.matched ? "MISMATCH" : "MATCH";
    if (outcome === "MATCH" && holder) {
      if (holder.userId) outcome = "DUPLICATE";
      // An earlier attempt that never became an account gives way to the person who has just matched again.
      else await tx.customer.update({ where: { id: holder.id }, data: { verifiedBvnHash: null, verifiedNinHash: null, accountStatus: "CLOSED", kycStatus: "CLOSED", onboardingSessions: { updateMany: { where: {}, data: { revokedAt: new Date() } } } } });
    }
    await tx.identityVerification.create({ data: { customerId: c.id, kind, provider, providerRef: r.reference, outcome, matchScore: match?.score ?? null, fieldResults: match ? json(match.fields) : undefined, manualReviewStatus: outcome === "SUSPECTED_FRAUD" ? "REQUIRED" : null } });
    let next: OnboardingStage = c.onboardingStage;
    if (outcome === "MATCH")
      next = kind === "BVN"
        ? await advance(tx, c, stage, { verifiedBvnHash: hash, registeredPhoneEnc: r.phone ? encrypt(r.phone, "phone") : null, registeredPhoneLast4: r.phone?.slice(-4) ?? null })
        : await advance(tx, c, stage, { verifiedNinHash: hash, kycStatus: "PARTIALLY_VERIFIED" });
    else await tx.customer.update({ where: { id: c.id }, data: { kycStatus: "FAILED" } });
    if (outcome === "DUPLICATE") await raiseAlert(tx, c.id, kind === "BVN" ? "duplicateBvn" : "duplicateNin");
    if (outcome === "SUSPECTED_FRAUD") await raiseAlert(tx, c.id, "providerWatchlist", { kind });
    if (kind === "NIN" && outcome === "MATCH") await notify(tx, c.id, "identity.verified");
    await audit(tx, actor(c, ip), `kyc.${provider}_checked`, "customer", c.id, { outcome, score: match?.score ?? null });
    return { outcome, next };
  }).then(async ({ outcome, next }) => {
    // Every failure reads the same to the customer, whatever the cause.
    if (outcome !== "MATCH") throw new AppError(422, "IDENTITY_NOT_CONFIRMED", kind === "BVN" ? MESSAGES.bvnMismatch : MESSAGES.ninMismatch);
    if (kind === "NIN") await screenCustomer(c.id);
    return { stage: next };
  });
}

// ── Stage 4: phone ──

export async function sendOtp(c: Customer, ip: string) {
  if (c.onboardingStage !== "PHONE_VERIFICATION") throw conflict("This step is not available right now.", "STAGE_NOT_AVAILABLE");
  const s = await getSetting("otp");
  // Only the number the BVN provider returned proves the link to the identity; the typed number does not.
  if (!c.registeredPhoneEnc) throw badRequest("We could not find a registered phone number to verify. Please contact support to complete this step.");
  const phone = decrypt(c.registeredPhoneEnc, "phone");
  const code = newOtp(s.length);
  const otp = await withTx(async (tx) => {
    await lockCustomer(tx, c.id);
    const today = await tx.otpSession.findMany({ where: { customerId: c.id, createdAt: { gt: new Date(Date.now() - 86_400_000) } }, orderBy: { createdAt: "desc" } });
    if (today[0] && Date.now() - today[0].createdAt.getTime() < s.resendCooldownSeconds * 1000) throw tooMany("Please wait a moment before asking for another code.");
    if (today.length >= s.maxSendsPerDay) throw tooMany("You have reached the limit for codes today. Please contact support to continue.");
    await tx.otpSession.updateMany({ where: { customerId: c.id, status: "PENDING" }, data: { status: "REPLACED" } });
    const row = await tx.otpSession.create({ data: { customerId: c.id, codeHash: "", destinationLast4: phone.slice(-4), provider: "sms", maxAttempts: s.maxAttempts, expiresAt: new Date(Date.now() + s.ttlSeconds * 1000) } });
    await tx.otpSession.update({ where: { id: row.id }, data: { codeHash: blindIndex(code, `otp:${row.id}`) } });
    await audit(tx, actor(c, ip), "kyc.otp_sent", "customer", c.id);
    return row;
  });
  try {
    const r = await call("sms", "otp", (p) => p.send({ to: phone, body: `${code} is your Paratus verification code. It expires in ${Math.round(s.ttlSeconds / 60)} minutes. Never share it with anyone, including Paratus staff.`, idempotencyKey: otp.id }));
    await db.otpSession.update({ where: { id: otp.id }, data: { providerRef: r.reference } });
  } catch {
    await db.otpSession.update({ where: { id: otp.id }, data: { status: "FAILED" } });
    throw unavailable("We could not send your code just now. Please try again shortly.");
  }
  return { last4: phone.slice(-4), expiresAt: otp.expiresAt.toISOString(), resendAt: new Date(otp.createdAt.getTime() + s.resendCooldownSeconds * 1000).toISOString() };
}

export async function verifyOtp(c: Customer, code: string, ip: string) {
  if (c.onboardingStage !== "PHONE_VERIFICATION") throw conflict("This step is not available right now.", "STAGE_NOT_AVAILABLE");
  const otp = await db.otpSession.findFirst({ where: { customerId: c.id, status: "PENDING" }, orderBy: { createdAt: "desc" } });
  const invalid = new AppError(422, "OTP_INVALID", MESSAGES.otpInvalid);
  if (!otp || otp.expiresAt < new Date()) throw invalid;
  // Take an attempt before comparing, so parallel guesses cannot exceed the limit.
  const took = await db.otpSession.updateMany({ where: { id: otp.id, status: "PENDING", attempts: { lt: otp.maxAttempts } }, data: { attempts: { increment: 1 } } });
  if (took.count !== 1) throw invalid;
  if (!safeEqual(blindIndex(code, `otp:${otp.id}`), otp.codeHash)) {
    const after = await db.otpSession.findUniqueOrThrow({ where: { id: otp.id } });
    if (after.attempts >= after.maxAttempts)
      await withTx(async (tx) => {
        await tx.otpSession.update({ where: { id: otp.id }, data: { status: "LOCKED" } });
        await raiseAlert(tx, c.id, "otpFailures", { attempts: after.attempts });
        await audit(tx, actor(c, ip), "kyc.otp_locked", "customer", c.id);
      });
    throw invalid;
  }
  return withTx(async (tx) => {
    const spent = await tx.otpSession.updateMany({ where: { id: otp.id, status: "PENDING" }, data: { status: "VERIFIED", verifiedAt: new Date() } });
    if (spent.count !== 1) throw invalid;
    const stage = await advance(tx, c, "PHONE_VERIFICATION", { phoneVerificationStatus: "VERIFIED", phoneVerifiedAt: new Date(), kycStatus: "VERIFIED" });
    await audit(tx, actor(c, ip), "kyc.phone_verified", "customer", c.id);
    return { stage };
  });
}

// ── Stage 5: email and secure continuation ──

export async function sendEmailVerification(c: Customer, email: string | undefined, ip: string) {
  if (c.onboardingStage !== "EMAIL_VERIFICATION" && c.onboardingStage !== "ACCOUNT_SECURITY") throw conflict("This step is not available right now.", "STAGE_NOT_AVAILABLE");
  const to = email ?? c.email;
  if (!to) throw badRequest("Enter your email address.", { email: "Enter your email address" });
  if (!(await hit(`email-verify:${c.id}`, 6, 3600))) throw tooMany();
  const { emailLinkHours } = await getSetting("onboarding");
  const taken = await db.user.findUnique({ where: { email: to } });
  if (email && email !== c.email) await db.customer.update({ where: { id: c.id }, data: { email } });
  if (taken) await sendSecretEmail(to, "email.exists", { link: appLink("/login") });
  else {
    const token = newToken();
    await withTx(async (tx) => {
      await tx.authToken.updateMany({ where: { customerId: c.id, type: "EMAIL_VERIFICATION", usedAt: null }, data: { usedAt: new Date() } });
      await tx.authToken.create({ data: { type: "EMAIL_VERIFICATION", customerId: c.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + emailLinkHours * 3_600_000) } });
      await audit(tx, actor(c, ip), "kyc.email_link_sent", "customer", c.id);
    });
    await sendSecretEmail(to, "email.verify", { name: c.firstName, reference: c.reference, link: appLink(`/onboarding/continue?token=${token}`), hours: String(emailLinkHours) }, c.id);
  }
  // Identical answer in both cases, so this cannot be used to discover who has an account.
  return { maskedEmail: maskEmail(to), expiresInHours: emailLinkHours };
}

export async function verifyEmail(token: string, client: ClientInfo) {
  return withTx(async (tx) => {
    const row = await consumeToken(tx, token, "EMAIL_VERIFICATION");
    const c = await tx.customer.findUniqueOrThrow({ where: { id: row.customerId! } });
    if (c.userId) throw conflict("Your account is already set up. Please sign in.", "ALREADY_REGISTERED");
    const stage = c.onboardingStage === "EMAIL_VERIFICATION" ? await advance(tx, c, "EMAIL_VERIFICATION", { emailVerifiedAt: new Date() }) : c.onboardingStage;
    await tx.onboardingSession.updateMany({ where: { customerId: c.id, revokedAt: null }, data: { revokedAt: new Date() } });
    const session = await newOnboardingSession(tx, c.id, client);
    await audit(tx, actor(c, client.ip), "kyc.email_verified", "customer", c.id);
    return { stage, session };
  });
}

/** Lets someone pick up an interrupted application from any device, via their own inbox. Always answers the same. */
export async function requestResume(reference: string, email: string, ip: string): Promise<void> {
  const c = await db.customer.findFirst({ where: { reference: reference.trim().toUpperCase(), email, userId: null, onboardingStage: { in: ["EMAIL_VERIFICATION", "ACCOUNT_SECURITY"] } } });
  if (c) await sendEmailVerification(c, undefined, ip);
}

// ── Stage 6: account ──

export async function createAccount(c: Customer, i: In<typeof schemas.accountSecurity>, client: ClientInfo) {
  if (c.onboardingStage !== "ACCOUNT_SECURITY" || !c.email || !c.emailVerifiedAt) throw conflict("Please verify your email address first.", "STAGE_NOT_AVAILABLE");
  assertStrongPassword(i.password, [c.firstName, c.middleName, c.lastName, c.email.split("@")[0]]);
  const passwordHash = await hashPassword(i.password);
  try {
    return await withTx(async (tx) => {
      const user = await tx.user.create({ data: { kind: "CUSTOMER", email: c.email!, fullName: `${c.firstName} ${c.lastName}`, passwordHash } });
      await advance(tx, c, "ACCOUNT_SECURITY", { userId: user.id });
      await tx.trustedDevice.create({ data: { userId: user.id, deviceId: client.deviceId, userAgent: client.userAgent } });
      await tx.onboardingSession.updateMany({ where: { customerId: c.id }, data: { revokedAt: new Date() } });
      await recordConsent(tx, c.id, ["TERMS", "PRIVACY_NOTICE"], client);
      const session = await createSession(tx, user.id, "CUSTOMER", client);
      await audit(tx, { id: user.id, label: user.fullName, ip: client.ip }, "auth.account_created", "user", user.id);
      return session;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("We could not create this account. If you already have one, please sign in.");
    throw e;
  }
}

// ── Stages 7 to 14 ──

export async function saveAddress(c: Customer, i: In<typeof schemas.addressSchema>, ip: string) {
  if (c.onboardingStage !== "COMPLETED") assertStage(c, "ADDRESS");
  const s = await getSetting("onboarding");
  if (s.genderRequired && !i.gender) throw badRequest("Please complete the highlighted fields.", { gender: "Choose an option" });
  if (s.stateOfOriginRequired && !i.stateOfOrigin) throw badRequest("Please complete the highlighted fields.", { stateOfOrigin: "Choose your state of origin" });
  const { NIGERIA } = await import("@/lib/nigeria");
  if (!NIGERIA[i.state]?.includes(i.lga)) throw badRequest("Please check your address.", { lga: "Choose a local government area in your state" });
  const v = await call("address", "verify", (p) => p.verify(i)).catch(() => null);
  return withTx(async (tx) => {
    await tx.customerAddress.updateMany({ where: { customerId: c.id, current: true }, data: { current: false } });
    await tx.customerAddress.create({ data: { customerId: c.id, line1: i.line1, city: i.city, lga: i.lga, state: i.state, postalCode: i.postalCode, monthsAtAddress: i.monthsAtAddress, verificationStatus: v?.status ?? "PENDING", verificationRef: v?.reference } });
    const profile = { gender: i.gender, nationality: i.nationality, maritalStatus: i.maritalStatus, stateOfOrigin: i.stateOfOrigin, residentialStatus: i.residentialStatus };
    if (c.onboardingStage === "COMPLETED") await tx.customer.update({ where: { id: c.id }, data: profile });
    const stage = c.onboardingStage === "COMPLETED" ? c.onboardingStage : await advance(tx, c, "ADDRESS", profile);
    await audit(tx, actor(c, ip), "customer.address_saved", "customer", c.id, { verification: v?.status ?? "PENDING" });
    return { stage };
  });
}

export async function saveEmployment(c: Customer, i: In<typeof schemas.employmentSchema>, ip: string) {
  if (c.onboardingStage !== "COMPLETED") assertStage(c, "EMPLOYMENT");
  if ((await getSetting("onboarding")).employerStateRequired && !i.employerState) throw badRequest("Please complete the highlighted fields.", { employerState: "Choose a state" });
  return withTx(async (tx) => {
    const employer = await tx.employer.findFirst({ where: { name: { equals: i.employerName, mode: "insensitive" } } });
    await tx.employment.updateMany({ where: { customerId: c.id, current: true }, data: { current: false } });
    await tx.employment.create({ data: { ...i, customerId: c.id, employerId: employer?.id, startDate: toDbDate(i.startDate), nextSalaryDate: toDbDate(i.nextSalaryDate) } });
    const stage = c.onboardingStage === "COMPLETED" ? c.onboardingStage : await advance(tx, c, "EMPLOYMENT");
    await audit(tx, actor(c, ip), "customer.employment_saved", "customer", c.id);
    return { stage };
  });
}

export async function saveIncome(c: Customer, i: In<typeof schemas.incomeSchema>, ip: string) {
  assertStage(c, "INCOME");
  return withTx(async (tx) => {
    await tx.incomeRecord.updateMany({ where: { customerId: c.id, current: true }, data: { current: false } });
    const rows = [{ kind: "SALARY", declaredKobo: i.salary, source: null as string | null }];
    if (i.otherIncome) rows.push({ kind: "OTHER", declaredKobo: i.otherIncome, source: i.otherIncomeSource ?? null });
    if (i.housingExpense) rows.push({ kind: "EXPENSE_HOUSING", declaredKobo: i.housingExpense, source: null });
    if (i.otherCommitments) rows.push({ kind: "EXPENSE_OTHER", declaredKobo: i.otherCommitments, source: null });
    await tx.incomeRecord.createMany({ data: rows.map((r) => ({ ...r, customerId: c.id })) });
    const stage = await advance(tx, c, "INCOME");
    await audit(tx, actor(c, ip), "customer.income_saved", "customer", c.id);
    return { stage };
  });
}

export async function saveObligations(c: Customer, i: In<typeof schemas.obligationsSchema>, ip: string) {
  assertStage(c, "EXISTING_LOANS");
  return withTx(async (tx) => {
    await tx.externalObligation.updateMany({ where: { customerId: c.id, current: true }, data: { current: false } });
    if (i.hasLoans)
      await tx.externalObligation.createMany({ data: i.loans.map((l) => ({ customerId: c.id, lenderName: l.lenderName, loanType: l.loanType, originalKobo: l.originalAmount, outstandingKobo: l.outstanding, repaymentKobo: l.repayment, frequency: l.frequency, nextRepaymentDate: l.nextRepaymentDate ? toDbDate(l.nextRepaymentDate) : null, maturityDate: l.maturityDate ? toDbDate(l.maturityDate) : null, status: l.status })) });
    const stage = await advance(tx, c, "EXISTING_LOANS");
    await audit(tx, actor(c, ip), "customer.obligations_declared", "customer", c.id, { count: i.hasLoans ? i.loans.length : 0 });
    return { stage };
  });
}

/** Name enquiry. The account must belong to the verified customer. */
export async function lookupAccount(c: Customer, i: In<typeof schemas.accountLookup>) {
  if (!(await hit(`name-enquiry:${c.id}`, 10, 3600))) throw tooMany();
  const bank = await db.bank.findUnique({ where: { code: i.bankCode } });
  if (!bank?.active) throw badRequest("Choose your bank from the list.", { bankCode: "Choose your bank" });
  const r = await call("bank", "name-enquiry", (p) => p.resolveAccount({ ...i, sandbox: hint(c) })).catch(() => { throw unavailable("We cannot reach your bank just now. Please try again shortly."); });
  // Never echo a stranger's name back: that would turn this form into a name-lookup tool.
  if (!r.valid || !r.accountName || !accountNameMatches(r.accountName, c)) throw new AppError(422, "ACCOUNT_NOT_CONFIRMED", MESSAGES.account, { accountNumber: "Check this account number" });
  return { accountName: r.accountName, bankName: bank.name, reference: r.reference };
}

export async function addBankAccount(c: Customer, i: In<typeof schemas.bankDetailsSchema>, client: ClientInfo) {
  if (c.onboardingStage !== "COMPLETED") assertStage(c, "BANK_DETAILS");
  const found = await lookupAccount(c, i);
  const accountHash = blindIndex(`${i.bankCode}:${i.accountNumber}`, "account");
  const result = await withTx(async (tx) => {
    const shared = await tx.bankAccount.findFirst({ where: { accountHash, customerId: { not: c.id } } });
    for (const flag of ["isSalary", "isDisbursement", "isRepayment"] as const) if (i[flag]) await tx.bankAccount.updateMany({ where: { customerId: c.id }, data: { [flag]: false } });
    const same = await tx.bankAccount.findFirst({ where: { customerId: c.id, accountHash } });
    const data = { accountName: found.accountName, accountType: i.accountType, isSalary: i.isSalary, isDisbursement: i.isDisbursement, isRepayment: i.isRepayment, status: "VERIFIED", provider: "bank", providerRef: found.reference };
    const account = same
      ? await tx.bankAccount.update({ where: { id: same.id }, data })
      : await tx.bankAccount.create({ data: { ...data, customerId: c.id, bankCode: i.bankCode, accountNumberEnc: encrypt(i.accountNumber, "account"), accountHash, last4: i.accountNumber.slice(-4) } });
    if (shared) await raiseAlert(tx, c.id, "sharedBankAccount");
    const stage = c.onboardingStage === "COMPLETED" ? c.onboardingStage : await advance(tx, c, "BANK_DETAILS");
    if (i.consentStatement) await recordConsent(tx, c.id, ["BANK_STATEMENT"], client);
    if (c.onboardingStage === "COMPLETED") await notify(tx, c.id, "security.contact", { what: "bank account" });
    await audit(tx, actor(c, client.ip), "customer.bank_account_added", "bank_account", account.id, { last4: account.last4 });
    return { stage, accountId: account.id };
  });
  let statement: "CONNECTED" | "UNAVAILABLE" | "NOT_REQUESTED" = "NOT_REQUESTED";
  if (i.consentStatement) statement = await connectOpenBanking(c.id).then(() => "CONNECTED" as const, () => "UNAVAILABLE" as const);
  return { ...result, statement };
}

/** Saves a statement and updates income evidence from it. */
export async function importStatement(tx: Tx, customerId: string, source: string, lines: StatementLine[], extra: { documentId?: string; providerRef?: string } = {}) {
  const employment = await tx.employment.findFirst({ where: { customerId, current: true } });
  const analysis = analyseStatement(lines, employment?.employerName);
  const { categorise } = await import("@/domain/statement");
  const s = await tx.statementImport.create({ data: { customerId, source, status: "ANALYSED", ...extra, periodFrom: toDbDate(analysis.from), periodTo: toDbDate(analysis.to), analysis: json(analysis) } });
  await tx.bankTransaction.createMany({ data: lines.map((l) => ({ statementId: s.id, date: toDbDate(l.date), description: l.description.slice(0, 200), amountKobo: l.amount, balanceKobo: l.balance ?? null, category: categorise(l, employment?.employerName) })) });
  if (analysis.salaryMonths > 0) {
    await tx.incomeRecord.updateMany({ where: { customerId, current: true, kind: "SALARY" }, data: { verifiedKobo: analysis.averageSalary, classification: "BANK_STATEMENT_VERIFIED", evidence: s.id } });
    await tx.employment.updateMany({ where: { customerId, current: true }, data: { verificationStatus: "PARTIALLY_VERIFIED", verificationMethod: "SALARY_ACCOUNT_ANALYSIS" } });
  }
  return { id: s.id, analysis };
}

export async function connectOpenBanking(customerId: string) {
  const [consent, account, c, { config }] = await Promise.all([
    db.consent.findFirst({ where: { customerId, type: "BANK_STATEMENT", withdrawnAt: null }, orderBy: { createdAt: "desc" } }),
    db.bankAccount.findFirst({ where: { customerId }, orderBy: [{ isSalary: "desc" }, { createdAt: "desc" }] }),
    db.customer.findUniqueOrThrow({ where: { id: customerId }, include: { incomes: { where: { current: true, kind: "SALARY" } }, employments: { where: { current: true } }, obligations: { where: { current: true } } } }),
    getPolicy(),
  ]);
  if (!consent) throw forbidden("Please give your consent before we read your statement.");
  if (!account) throw badRequest("Add a bank account first.");
  const today = lagosToday();
  const r = await call("openBanking", "statement", (p) => p.fetchStatement({
    bankCode: account.bankCode, accountNumber: decrypt(account.accountNumberEnc, "account"), months: config.statementMonths, today, consentReference: consent.id,
    sandbox: { ...hint(c), bvn: decrypt(c.bvnEnc!, "bvn"), salary: c.incomes[0]?.declaredKobo, salaryDay: c.employments[0]?.salaryDay, employer: c.employments[0]?.employerName, debts: sandboxDebts(c.obligations) },
  })).catch(() => { throw unavailable("We cannot reach your bank just now. You can upload a statement instead."); });
  return withTx((tx) => importStatement(tx, customerId, "OPEN_BANKING", r.lines, { providerRef: r.reference }));
}
export const sandboxDebts = (rows: { lenderName: string; loanType: string; repaymentKobo: number; outstandingKobo: number; status: string }[]) =>
  rows.filter((o) => o.status !== "SETTLED").map((o) => ({ lender: o.lenderName, type: o.loanType, monthly: o.repaymentKobo, outstanding: o.outstandingKobo }));

export async function saveNextOfKin(c: Customer, i: In<typeof schemas.nextOfKinSchema>, ip: string) {
  assertStage(c, "NEXT_OF_KIN");
  return withTx(async (tx) => {
    await tx.nextOfKin.updateMany({ where: { customerId: c.id, current: true }, data: { current: false } });
    await tx.nextOfKin.create({ data: { ...i, customerId: c.id } });
    const stage = await advance(tx, c, "NEXT_OF_KIN");
    await audit(tx, actor(c, ip), "customer.next_of_kin_saved", "customer", c.id);
    return { stage };
  });
}

export async function finishDocuments(c: Customer) {
  assertStage(c, "DOCUMENTS");
  if ((await getSetting("onboarding")).proofOfAddressRequired && !(await db.document.count({ where: { customerId: c.id, category: "PROOF_OF_ADDRESS" } }))) throw badRequest("Please upload proof of address to continue.");
  return withTx(async (tx) => ({ stage: await advance(tx, c, "DOCUMENTS") }));
}

export async function submitOnboarding(c: Customer, client: ClientInfo) {
  if (c.onboardingStage !== "REVIEW") throw conflict("Please complete the earlier steps first.", "STAGE_NOT_AVAILABLE");
  return withTx(async (tx) => {
    const missing = await Promise.all([
      tx.customerAddress.count({ where: { customerId: c.id, current: true } }), tx.employment.count({ where: { customerId: c.id, current: true } }),
      tx.incomeRecord.count({ where: { customerId: c.id, current: true, kind: "SALARY" } }), tx.bankAccount.count({ where: { customerId: c.id, status: "VERIFIED" } }),
    ]);
    if (missing.includes(0) || c.kycStatus !== "VERIFIED" && c.kycStatus !== "RESTRICTED") throw conflict("Some required information is missing. Please review the earlier steps.");
    await recordConsent(tx, c.id, ["CREDIT_BUREAU"], client);
    const stage = await advance(tx, c, "REVIEW", { onboardingCompletedAt: new Date() });
    await notify(tx, c.id, "onboarding.completed");
    await audit(tx, actor(c, client.ip), "onboarding.completed", "customer", c.id);
    return { stage };
  });
}
