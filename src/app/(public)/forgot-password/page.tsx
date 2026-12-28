import type { Metadata } from "next";
import { ActionForm } from "@/components/form";
import { AuthCard } from "@/components/site";
import { TextLink } from "@/components/ui";

export const metadata: Metadata = { title: "Reset your password" };
export default function Forgot() {
  return (
    <AuthCard title="Reset your password" intro="Enter your email address and we will send a link to choose a new password." footer={<TextLink href="/login">Back to sign in</TextLink>}>
      <ActionForm action="/auth/forgot-password" submit="Send reset link" wideSubmit success="If that address has a Paratus account, a reset link is on its way. It works once and expires in 30 minutes." fields={[{ name: "email", label: "Email address", type: "email", autoComplete: "username" }]} />
    </AuthCard>
  );
}
