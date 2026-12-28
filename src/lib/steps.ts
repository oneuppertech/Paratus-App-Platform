import type { OnboardingStage } from "@/generated/prisma/enums";

/** Page address, stage and group for each onboarding screen. */
export const STEPS: { slug: string; stage: OnboardingStage; group: string; title: string }[] = [
  { slug: "personal-information", stage: "PERSONAL_INFORMATION", group: "Identity", title: "Tell us who you are" },
  { slug: "bvn-verification", stage: "BVN_VERIFICATION", group: "Identity", title: "Verify your BVN" },
  { slug: "nin-verification", stage: "NIN_VERIFICATION", group: "Identity", title: "Verify your NIN" },
  { slug: "phone-verification", stage: "PHONE_VERIFICATION", group: "Identity", title: "Verify Your Phone Number" },
  { slug: "email-verification", stage: "EMAIL_VERIFICATION", group: "Account", title: "Verify your email address" },
  { slug: "account-security", stage: "ACCOUNT_SECURITY", group: "Account", title: "Secure your account" },
  { slug: "address", stage: "ADDRESS", group: "About you", title: "Where do you live?" },
  { slug: "employment", stage: "EMPLOYMENT", group: "About you", title: "Your employment" },
  { slug: "income", stage: "INCOME", group: "Money", title: "Your income and expenses" },
  { slug: "existing-loans", stage: "EXISTING_LOANS", group: "Money", title: "Your existing loans" },
  { slug: "bank-details", stage: "BANK_DETAILS", group: "Money", title: "Your bank account" },
  { slug: "next-of-kin", stage: "NEXT_OF_KIN", group: "Finish", title: "Your next of kin" },
  { slug: "documents", stage: "DOCUMENTS", group: "Finish", title: "Your documents" },
  { slug: "review", stage: "REVIEW", group: "Finish", title: "Check your answers" },
  { slug: "completed", stage: "COMPLETED", group: "Finish", title: "You are all set" },
];
export const GROUPS = ["Identity", "Account", "About you", "Money", "Finish"];
export const slugOf = (s: OnboardingStage): string => STEPS.find((x) => x.stage === s)!.slug;
