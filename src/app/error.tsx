"use client";
import { Button, Card, LinkButton } from "@/components/ui";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main id="main" className="mx-auto max-w-lg px-4 py-16"><Card><h1 className="text-2xl font-semibold">This page did not load</h1><p className="mt-2">Nothing you saved has been lost. Please try again. If it keeps happening, contact support{error.digest && ` and quote ${error.digest}`}.</p><div className="mt-6 flex flex-wrap gap-3"><Button onClick={reset}>Try again</Button><LinkButton href="/contact" variant="secondary">Contact support</LinkButton></div></Card></main>;
}
