import type { Metadata } from "next";
import { AuthCard } from "@/components/site";
import { ResetPassword } from "@/components/token";

export const metadata: Metadata = { title: "Choose a new password" };
export default function Reset() { return <AuthCard title="Choose a new password"><ResetPassword /></AuthCard>; }
