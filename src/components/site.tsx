import { FlaskConical, Menu } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { isDemo, sandboxOn } from "@/server/page";
import { getSetting } from "@/server/settings";
import { LinkButton, Logo } from "./ui";

export function DemoBanner() {
  if (!isDemo()) return null;
  return (
    <p className="no-print flex items-center justify-center gap-2 bg-ink px-4 py-2 text-center text-sm text-white">
      <FlaskConical aria-hidden className="hidden size-4 shrink-0 sm:block" />
      <span>Demo environment. No real money, identities or credit checks.{sandboxOn() && <> <Link href="/sandbox" className="font-semibold underline underline-offset-3">Open test tools</Link></>}</span>
    </p>
  );
}
const NAV = [["/products", "Loans"], ["/how-it-works", "How it works"], ["/loan-calculator", "Loan calculator"], ["/contact", "Help"]] as const;
export function SiteHeader() {
  return (
    <header className="border-b border-line bg-white">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Link href="/" aria-label="Paratus home"><Logo className="h-6 sm:h-7" /></Link>
        <nav aria-label="Main" className="ml-4 hidden gap-1 lg:flex">{NAV.map(([href, label]) => <Link key={href} href={href} className="rounded-lg px-3 py-2 text-[15px] font-medium text-body hover:bg-mist hover:text-ink">{label}</Link>)}</nav>
        <div className="ml-auto flex items-center gap-2">
          <LinkButton href="/login" variant="ghost" className="hidden sm:inline-flex">Sign In</LinkButton>
          <LinkButton href="/register" className="px-4">Apply for a Loan</LinkButton>
          <details className="group relative lg:hidden">
            <summary aria-label="Menu" className="grid size-11 place-items-center rounded-lg marker:content-none hover:bg-mist"><Menu aria-hidden className="size-5 text-ink" /></summary>
            <nav aria-label="Mobile" className="absolute right-0 z-20 mt-2 w-60 rounded-xl border border-line bg-white p-2 shadow-lift">{[...NAV, ["/login", "Sign In"] as const].map(([href, label]) => <Link key={href} href={href} className="block rounded-lg px-3 py-3 font-medium text-ink hover:bg-mist">{label}</Link>)}</nav>
          </details>
        </div>
      </div>
    </header>
  );
}
export async function SiteFooter() {
  const c = await getSetting("company");
  const groups: [string, [string, string][]][] = [
    ["Borrowing", [["/eligibility", "Check eligibility"], ["/products", "Loan products"], ["/loan-calculator", "Loan calculator"], ["/how-it-works", "How it works"]]],
    ["Your account", [["/login", "Sign In"], ["/register", "Apply for a Loan"], ["/onboarding/continue", "Resume an application"], ["/forgot-password", "Reset password"]]],
    ["Legal and help", [["/privacy", "Privacy notice"], ["/terms", "Terms and conditions"], ["/complaints-policy", "Complaints"], ["/contact", "Contact us"]]],
  ];
  return (
    <footer className="mt-auto bg-ink text-[15px] text-[#cfc9ca]">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <Logo dark className="h-8" />
          <address className="mt-5 space-y-1 not-italic"><a className="block hover:text-white" href={`tel:${c.supportPhone}`}>{c.supportPhone}</a><a className="block hover:text-white" href={`mailto:${c.supportEmail}`}>{c.supportEmail}</a><a className="block hover:text-white" href="https://www.paratusbanca.com" rel="noopener">www.paratusbanca.com</a></address>
        </div>
        {groups.map(([title, links]) => <nav key={title} aria-label={title}><h2 className="mb-3 font-semibold text-white">{title}</h2><ul className="space-y-2.5">{links.map(([href, label]) => <li key={href}><Link href={href} className="hover:text-white">{label}</Link></li>)}</ul></nav>)}
      </div>
      <div className="border-t border-white/10"><div className="mx-auto max-w-6xl space-y-1.5 px-4 py-6 text-sm sm:px-6">
        <p>{c.legalName}. Registration number: {c.registrationNumber}. Address: {c.businessAddress}. Lending licence: {c.lendingLicence}.</p>
        {c.additionalDisclosures && <p>{c.additionalDisclosures}</p>}
      </div></div>
    </footer>
  );
}
export function Prose({ title, intro, children, updated }: { title: string; intro?: ReactNode; children: ReactNode; updated?: string }) {
  return (
    <article className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <h1 className="display text-5xl">{title}</h1>
      {intro && <p className="mt-4 text-lg">{intro}</p>}
      {updated && <p className="mt-2 text-sm text-muted">{updated}</p>}
      <div className="mt-8 space-y-4 leading-relaxed [&_h2]:mt-9 [&_h2]:text-xl [&_h2]:font-semibold [&_li]:mt-1.5 [&_ul]:list-disc [&_ul]:pl-5">{children}</div>
    </article>
  );
}
export function AuthCard({ title, intro, children, footer }: { title: string; intro?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-md px-4 py-10 sm:py-16">
      <h1 className="text-[28px] font-semibold tracking-tight">{title}</h1>
      {intro && <p className="mt-2">{intro}</p>}
      <div className="mt-6 rounded-2xl border border-line bg-white p-5 shadow-card sm:p-7">{children}</div>
      {footer && <div className="mt-5 text-[15px]">{footer}</div>}
    </div>
  );
}
