import { db, json, type Tx } from "../db";
import { getSetting } from "../settings";
import { openCase } from "./compliance";

export const RISK_RULES = {
  duplicateBvn: "BVN already linked to another customer",
  duplicateNin: "NIN already linked to another customer",
  sharedBankAccount: "Bank account used by another customer",
  sharedDevice: "Device used by several customers",
  repeatedMismatch: "Repeated identity mismatches",
  otpFailures: "Excessive one-time code failures",
  applicationVelocity: "Unusual number of applications",
  restrictedAssociation: "Linked to a restricted account",
  providerWatchlist: "Identity number flagged by the provider",
} as const;
export type RiskRule = keyof typeof RISK_RULES;

/**
 * Records one indicator. Indicators only add up: a single weak one never holds an account.
 * Crossing the hold weight opens a compliance case for a person to review.
 */
export async function raiseAlert(tx: Tx, customerId: string, rule: RiskRule, detail: Record<string, unknown> = {}): Promise<void> {
  if (await tx.riskAlert.findFirst({ where: { customerId, rule, status: "OPEN" } })) return;
  const s = await getSetting("risk");
  const weight = rule === "providerWatchlist" ? s.holdWeight : s[rule];
  if (weight === 0) return;
  await tx.riskAlert.create({ data: { customerId, rule, weight, severity: weight >= s.holdWeight ? "HIGH" : weight >= s.holdWeight / 2 ? "MEDIUM" : "LOW", detail: json(detail) } });
  if ((await openRiskWeight(tx, customerId)) >= s.holdWeight) await openCase(tx, customerId, "FRAUD_REVIEW", "Combined risk indicators reached the hold level.", "HIGH");
}
export async function openRiskWeight(tx: Tx | typeof db, customerId: string): Promise<number> {
  return (await tx.riskAlert.aggregate({ where: { customerId, status: "OPEN" }, _sum: { weight: true } }))._sum.weight ?? 0;
}

export async function checkDevice(tx: Tx, customerId: string, deviceId: string | null): Promise<void> {
  if (!deviceId) return;
  const s = await getSetting("risk");
  const others = await tx.customer.findMany({ where: { deviceId, id: { not: customerId } }, select: { accountStatus: true } });
  if (others.length + 1 >= s.sharedDeviceThreshold) await raiseAlert(tx, customerId, "sharedDevice", { customersOnDevice: others.length + 1 });
  if (others.some((o) => o.accountStatus === "RESTRICTED")) await raiseAlert(tx, customerId, "restrictedAssociation", { via: "device" });
}
