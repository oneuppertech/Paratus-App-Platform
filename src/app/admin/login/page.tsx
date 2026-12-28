import type { Metadata } from "next";
import { ActionForm } from "@/components/form";
import { AuthCard, DemoBanner } from "@/components/site";
import { Logo } from "@/components/ui";

export const metadata: Metadata = { title: "Staff sign in", robots: { index: false } };
export default function StaffLogin() {
  return <div className="min-h-dvh bg-mist"><DemoBanner /><main id="main" className="pt-10"><div className="mx-auto max-w-md px-4"><Logo className="h-8" /></div><AuthCard title="Staff sign in" intro="For authorised Paratus staff. Activity is recorded."><ActionForm action="/auth/staff-login" schema="loginSchema" submit="Continue" wideSubmit fields={[{ name: "email", label: "Work email", type: "email", autoComplete: "username" }, { name: "password", label: "Password", type: "password", autoComplete: "current-password" }]} /></AuthCard></main></div>;
}
