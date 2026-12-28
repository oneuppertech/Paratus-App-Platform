import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui";
import { sandboxOn } from "@/server/page";

export const metadata: Metadata = { title: "Test tools", robots: { index: false } };
export const dynamic = "force-dynamic";
export default function SandboxLayout({ children }: { children: ReactNode }) {
  if (!sandboxOn()) notFound();
  return <div className="min-h-dvh bg-mist"><header className="border-b border-line bg-white"><div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6"><Link href="/" aria-label="Paratus home"><Logo className="h-6" /></Link><span className="text-sm font-semibold text-brand">Test tools</span></div></header><main id="main" className="mx-auto max-w-5xl px-4 py-8 sm:px-6">{children}</main></div>;
}
