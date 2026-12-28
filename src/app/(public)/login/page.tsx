import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/form";
import { AuthCard } from "@/components/site";
import { TextLink } from "@/components/ui";
import { currentUser } from "@/server/page";

export const metadata: Metadata = { title: "Sign in" };
export default async function Login() {
  if ((await currentUser())?.kind === "CUSTOMER") redirect("/dashboard");
  return (
    <AuthCard title="Sign in" footer={<>New to Paratus? <TextLink href="/register">Apply for a loan</TextLink></>}>
      <ActionForm action="/auth/login" schema="loginSchema" submit="Sign In" wideSubmit submitLook={{ size: "lg" }} fields={[{ name: "email", label: "Email address", type: "email", autoComplete: "username" }, { name: "password", label: "Password", type: "password", autoComplete: "current-password" }]} />
      <p className="mt-4 text-center text-[15px]"><TextLink href="/forgot-password">Forgot your password?</TextLink></p>
    </AuthCard>
  );
}
