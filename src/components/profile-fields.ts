import { EMPLOYMENT_STATUS, PAY_FREQUENCY } from "@/domain/config";
import { EMPLOYMENT_TYPES } from "@/lib/schemas";
import { STATES } from "@/lib/nigeria";
import type { FieldSpec, Option } from "./form";

const opts = (o: Record<string, string>): Option[] => Object.entries(o).map(([value, label]) => ({ value, label }));
export const employmentFields = (stateRequired: boolean): FieldSpec[] => [
  { name: "status", label: "Employment status", type: "select", options: opts(EMPLOYMENT_STATUS), half: true }, { name: "type", label: "Employment type", type: "select", options: opts(EMPLOYMENT_TYPES), half: true },
  { name: "employerName", label: "Employer name", autoComplete: "organization" }, { name: "jobTitle", label: "Job title", half: true, autoComplete: "organization-title" }, { name: "department", label: "Department", optional: true, half: true },
  { name: "startDate", label: "Date you started", type: "date", half: true }, { name: "staffId", label: "Staff ID", optional: true, half: true },
  { name: "payFrequency", label: "How often are you paid?", type: "select", options: opts(PAY_FREQUENCY), half: true }, { name: "salaryDay", label: "Day of the month you are paid", type: "number", half: true, hint: "Use 31 for the last day of the month" }, { name: "nextSalaryDate", label: "Next salary date", type: "date", half: true },
  { name: "employerState", label: "Employer's state", type: "select", options: STATES.map((s) => ({ value: s, label: s })), optional: !stateRequired, half: true }, { name: "employerAddress", label: "Employer address", optional: true },
  { name: "employerPhone", label: "Employer phone", type: "tel", optional: true, half: true }, { name: "employerEmail", label: "Employer email", type: "email", optional: true, half: true },
];
export const bankFields = (banks: { code: string; name: string }[]): FieldSpec[] => [
  { name: "bankCode", label: "Bank", type: "select", options: banks.map((b) => ({ value: b.code, label: b.name })) },
  { name: "accountNumber", label: "Account number", type: "digits", max: 10, half: true, hint: "10 digits" }, { name: "accountType", label: "Account type", type: "select", options: [{ value: "SAVINGS", label: "Savings" }, { value: "CURRENT", label: "Current" }], half: true },
  { name: "isSalary", label: "My salary is paid into this account", type: "check" }, { name: "isDisbursement", label: "Pay my loans into this account", type: "check" }, { name: "isRepayment", label: "Use this account for repayments", type: "check" },
];
