import { z } from "zod";
import { creditPolicySchema, DEFAULT_POLICY, type CreditPolicy } from "@/domain/config";
import { fromDbDate, type IsoDate } from "@/domain/dates";
import { configDb, json, type Tx } from "./db";

const TBC = "[To be confirmed by Paratus legal]";

/** Everything here is editable at /admin/settings through maker-checker approval. */
export const SETTINGS = {
  company: {
    title: "Company and regulatory details",
    schema: z.object({
      legalName: z.string().default("ParatusApp Ltd"),
      registrationNumber: z.string().default(TBC),
      businessAddress: z.string().default(TBC),
      lendingLicence: z.string().default(TBC),
      supportEmail: z.string().default("kfk@paratusbanca.com"),
      supportPhone: z.string().default("08025200000"),
      website: z.string().default("www.paratusapp.com"),
      privacyOfficer: z.string().default(TBC),
      complaintEscalation: z.string().default(TBC),
      regulatorContact: z.string().default(TBC),
      additionalDisclosures: z.string().default(""),
    }),
  },
  identity: {
    title: "Identity matching",
    schema: z.object({
      allowNameOrderSwap: z.boolean().default(false),
      matchMiddleName: z.boolean().default(true),
      requirePhoneMatch: z.boolean().default(false),
      maxEditDistance: z.number().int().min(0).max(2).default(0),
      maxAttempts: z.number().int().min(1).max(10).default(3),
      lockoutMinutes: z.number().int().min(1).max(1440).default(30),
    }),
  },
  otp: {
    title: "One-time codes",
    schema: z.object({
      length: z.number().int().min(4).max(8).default(6),
      ttlSeconds: z.number().int().min(60).max(900).default(300),
      maxAttempts: z.number().int().min(3).max(10).default(5),
      resendCooldownSeconds: z.number().int().min(15).max(600).default(60),
      maxSendsPerDay: z.number().int().min(1).max(20).default(6),
    }),
  },
  onboarding: {
    title: "Onboarding",
    schema: z.object({
      sessionHours: z.number().int().min(1).max(720).default(72),
      emailLinkHours: z.number().int().min(1).max(168).default(24),
      minNameLength: z.number().int().min(1).max(5).default(2),
      genderRequired: z.boolean().default(true),
      stateOfOriginRequired: z.boolean().default(false),
      employerStateRequired: z.boolean().default(true),
      proofOfAddressRequired: z.boolean().default(false),
    }),
  },
  disbursement: {
    title: "Disbursement controls",
    schema: z.object({
      /** 0 means every disbursement needs a release proposal and a second approver. */
      autoReleaseMaxKobo: z.number().int().min(0).default(0),
    }),
  },
  risk: {
    title: "Fraud indicators",
    schema: z.object({
      holdWeight: z.number().int().min(1).default(60),
      duplicateBvn: z.number().int().min(0).default(100),
      duplicateNin: z.number().int().min(0).default(100),
      sharedBankAccount: z.number().int().min(0).default(50),
      sharedDevice: z.number().int().min(0).default(25),
      sharedDeviceThreshold: z.number().int().min(2).default(3),
      repeatedMismatch: z.number().int().min(0).default(25),
      otpFailures: z.number().int().min(0).default(20),
      applicationVelocity: z.number().int().min(0).default(20),
      velocityPerWeek: z.number().int().min(2).default(4),
      restrictedAssociation: z.number().int().min(0).default(60),
    }),
  },
  collections: {
    title: "Collections conduct",
    schema: z.object({
      contactFromHour: z.number().int().min(0).max(23).default(8),
      contactToHour: z.number().int().min(1).max(24).default(18),
      maxRemindersPerWeek: z.number().int().min(1).max(7).default(3),
      reminderDaysBefore: z.array(z.number().int().min(1).max(14)).default([3, 1]),
    }),
  },
  service: {
    title: "Deadlines and reporting",
    schema: z.object({
      complaintDays: z.number().int().min(1).max(60).default(14),
      urgentComplaintDays: z.number().int().min(1).max(30).default(5),
      dataRequestDays: z.number().int().min(1).max(60).default(30),
      bureauReportingSchedule: z.string().max(300).default(TBC),
      regulatoryReportingDeadlines: z.string().max(1000).default(TBC),
    }),
  },
} as const;
export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]["schema"]>;
export const isSettingKey = (k: string): k is SettingKey => k in SETTINGS;

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const row = await configDb.setting.findUnique({ where: { key: key as string } });
  return SETTINGS[key].schema.parse(row?.value ?? {}) as SettingValue<K>;
}
export async function saveSetting(tx: Tx, key: SettingKey, value: unknown): Promise<void> {
  const v = json(SETTINGS[key].schema.parse(value));
  await tx.setting.upsert({ where: { key }, create: { key, value: v }, update: { value: v } });
}

export async function getPolicy(): Promise<{ version: number; config: CreditPolicy }> {
  const row = await configDb.creditPolicyVersion.findFirst({ where: { status: "ACTIVE" } });
  return row ? { version: row.version, config: creditPolicySchema.parse(row.config) } : { version: 0, config: DEFAULT_POLICY };
}
export async function getHolidays(): Promise<Set<IsoDate>> {
  return new Set((await configDb.publicHoliday.findMany()).map((h) => fromDbDate(h.date)));
}
