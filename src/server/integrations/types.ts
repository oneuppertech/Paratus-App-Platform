import type { IsoDate } from "@/domain/dates";
import type { Kobo } from "@/domain/money";
import type { StatementLine } from "@/domain/statement";
import type { RepaymentFrequency } from "@/domain/config";

/**
 * Contracts every provider adapter implements. Business code depends only on these, so a live
 * provider is added by writing one adapter and registering it in ./index.ts.
 */
export type ProviderErrorKind = "TIMEOUT" | "UNAVAILABLE" | "ERROR" | "INVALID_RESPONSE" | "REJECTED";
export class ProviderError extends Error {
  constructor(readonly kind: ProviderErrorKind, message: string) {
    super(message);
    this.name = "ProviderError";
  }
}

/** Facts only the mock providers use to stay consistent with the demo customer. Live adapters must ignore it. */
export interface SandboxHint { firstName?: string; middleName?: string; lastName?: string; dateOfBirth?: IsoDate; phone?: string; salary?: Kobo; salaryDay?: number; employer?: string; bvn?: string; debts?: { lender: string; type: string; monthly: Kobo; outstanding: Kobo }[] }

export interface IdentityLookup { idNumber: string; consentReference: string; sandbox?: SandboxHint }
export interface IdentityResponse {
  reference: string;
  found: boolean;
  watchlisted?: boolean;
  firstName?: string;
  middleName?: string | null;
  lastName?: string;
  dateOfBirth?: IsoDate | null;
  /** Number registered with the identity, when the provider is allowed to return it. */
  phone?: string | null;
}
export interface IdentityProvider {
  name: string;
  verifyBvn(q: IdentityLookup): Promise<IdentityResponse>;
  verifyNin(q: IdentityLookup): Promise<IdentityResponse>;
}
export interface SmsProvider { name: string; send(m: { to: string; body: string; idempotencyKey: string }): Promise<{ reference: string }> }
export interface EmailProvider { name: string; send(m: { to: string; subject: string; text: string; html: string; idempotencyKey: string }): Promise<{ reference: string }> }
export interface BankProvider {
  name: string;
  resolveAccount(q: { bankCode: string; accountNumber: string; sandbox?: SandboxHint }): Promise<{ reference: string; valid: boolean; accountName?: string }>;
}
export interface OpenBankingProvider {
  name: string;
  fetchStatement(q: { bankCode: string; accountNumber: string; months: number; today: IsoDate; consentReference: string; sandbox?: SandboxHint }): Promise<{ reference: string; lines: StatementLine[] }>;
}
export interface BureauFacility { lenderName: string; loanType: string; outstanding: Kobo; repayment: Kobo; frequency: RepaymentFrequency; status: "ACTIVE" | "CLOSED" | "OVERDUE" | "DEFAULT"; daysPastDue: number; openedAt?: IsoDate; maturityDate?: IsoDate }
export interface BureauReportData { reference: string; score: number | null; enquiries90d: number; facilities: BureauFacility[] }
export interface BureauProvider { name: string; fetchReport(q: { bvn: string; firstName: string; lastName: string; dateOfBirth: IsoDate; consentReference: string; sandbox?: SandboxHint }): Promise<BureauReportData> }
export type RailStatus = "PROCESSING" | "SUCCESSFUL" | "FAILED" | "UNKNOWN";
export interface PaymentProvider {
  name: string;
  createCheckout(q: { reference: string; amount: Kobo; email: string; returnUrl: string }): Promise<{ providerRef: string; checkoutUrl: string }>;
  getPayment(providerRef: string): Promise<{ status: RailStatus; amount: Kobo }>;
  createVirtualAccount(q: { customerReference: string; accountName: string }): Promise<{ providerRef: string; bankName: string; accountNumber: string; accountName: string }>;
}
export interface DisbursementProvider {
  name: string;
  /** Must be idempotent on the key: resubmitting returns the original transfer. */
  submit(q: { idempotencyKey: string; amount: Kobo; bankCode: string; accountNumber: string; accountName: string; narration: string }): Promise<{ providerRef: string; status: RailStatus }>;
  getTransfer(q: { providerRef?: string; idempotencyKey: string }): Promise<{ providerRef?: string; status: RailStatus; reason?: string }>;
}
export interface DirectDebitProvider {
  name: string;
  createMandate(q: { reference: string; bankCode: string; accountNumber: string; maxAmount: Kobo }): Promise<{ providerRef: string; status: "ACTIVE" | "PENDING" }>;
  cancelMandate(providerRef: string): Promise<void>;
}
export interface ScreeningProvider { name: string; screen(q: { kind: "SANCTIONS" | "PEP"; firstName: string; lastName: string; dateOfBirth: IsoDate }): Promise<{ reference: string; result: "CLEAR" | "POTENTIAL_MATCH" }> }
export interface AddressProvider { name: string; verify(q: { line1: string; city: string; lga: string; state: string }): Promise<{ reference: string; status: "VERIFIED" | "MANUAL_REVIEW" }> }
export interface DocumentProvider { name: string; authenticate(q: { category: string; mime: string; bytes: Buffer }): Promise<{ reference: string; status: "PASSED" | "MANUAL_REVIEW" }> }
export interface MalwareScanner { name: string; scan(bytes: Buffer): Promise<{ clean: boolean }> }

export interface Providers {
  identity: IdentityProvider; sms: SmsProvider; email: EmailProvider; bank: BankProvider; openBanking: OpenBankingProvider; bureau: BureauProvider;
  payments: PaymentProvider; disbursement: DisbursementProvider; directDebit: DirectDebitProvider; screening: ScreeningProvider;
  address: AddressProvider; documents: DocumentProvider; malware: MalwareScanner;
}
export type Integration = keyof Providers;
