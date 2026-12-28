import type { Metadata } from "next";
import { AuthCard } from "@/components/site";
import { GuarantorResponse } from "@/components/token";

export const metadata: Metadata = { title: "Guarantor invitation", robots: { index: false } };
export default function Guarantor() { return <AuthCard title="Guarantor invitation"><GuarantorResponse /></AuthCard>; }
