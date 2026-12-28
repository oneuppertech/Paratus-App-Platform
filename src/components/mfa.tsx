"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { ActionForm } from "./form";
import { Alert, Button } from "./ui";

export function Mfa({ enrolled }: { enrolled: boolean }) {
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [error, setError] = useState("");
  const form = <ActionForm action="/auth/mfa/verify" submit="Verify" wideSubmit then="/admin" fields={[{ name: "code", label: "6-digit code", type: "digits", max: 6, autoComplete: "one-time-code" }]} />;
  if (enrolled) return form;
  if (!setup) return <div className="space-y-4">{error && <Alert tone="bad" live>{error}</Alert>}<p>Your account needs an authenticator app, such as Google Authenticator or Microsoft Authenticator.</p><Button className="w-full" onClick={async () => { try { setSetup(await api("POST", "/auth/mfa/setup")); } catch (e) { setError((e as Error).message); } }}>Set up authenticator</Button></div>;
  return <div className="space-y-5"><div><p>In your authenticator app, choose to enter a setup key, then type this:</p><p className="mt-3 break-all rounded-xl bg-mist p-4 font-mono text-lg tracking-wider text-ink">{setup.secret.match(/.{1,4}/g)?.join(" ")}</p><p className="mt-2 text-sm text-muted">Type: time-based. On this phone already? <a className="font-medium text-brand underline" href={setup.uri}>Open my authenticator app</a></p></div>{form}</div>;
}
