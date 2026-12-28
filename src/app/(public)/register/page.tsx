import type { Metadata } from "next";
import { AuthCard } from "@/components/site";
import { LinkButton, TextLink } from "@/components/ui";

export const metadata: Metadata = { title: "Apply for a loan" };
export default function Register() {
  return (
    <AuthCard title="Apply for a loan" intro="Setting up your account takes about 10 minutes. You can save your place and return." footer={<>Already have an account? <TextLink href="/login">Sign in</TextLink></>}>
      <p className="font-semibold text-ink">Have these ready</p>
      <ul className="mt-2 list-disc space-y-1.5 pl-5"><li>Your Bank Verification Number (BVN)</li><li>Your National Identification Number (NIN)</li><li>The phone linked to your BVN, to receive a code</li><li>Your employment and salary details</li><li>A bank account in your own name</li></ul>
      <LinkButton href="/onboarding/personal-information" size="lg" className="mt-6 w-full">Start my application</LinkButton>
      <LinkButton href="/onboarding/continue" variant="ghost" className="mt-2 w-full">Resume an application</LinkButton>
    </AuthCard>
  );
}
