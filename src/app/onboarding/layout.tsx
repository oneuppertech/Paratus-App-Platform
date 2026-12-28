import { LifeBuoy, LockKeyhole } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { DemoBanner } from "@/components/site";
import { Logo, TextLink } from "@/components/ui";

export const metadata: Metadata = { title: "Account setup", robots: { index: false } };
export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-mist">
      <DemoBanner />
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" aria-label="Paratus home"><Logo className="h-6" /></Link>
          <div className="flex items-center gap-4 text-sm"><span className="hidden items-center gap-1.5 font-medium text-good sm:flex"><LockKeyhole aria-hidden className="size-4" />Secure onboarding</span><Link href="/contact" className="flex items-center gap-1.5 font-medium text-ink hover:text-brand"><LifeBuoy aria-hidden className="size-4" />Contact Support</Link></div>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:px-6 sm:py-10">{children}</main>
      <footer className="no-print mx-auto max-w-3xl px-4 pb-8 text-sm text-muted sm:px-6">Your BVN and NIN are encrypted and used only to confirm your identity and assess your loan. Your progress is saved after each step. <TextLink href="/privacy">Privacy notice</TextLink></footer>
    </div>
  );
}
