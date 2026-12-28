"use client";
import { useEffect, useState, type ReactNode } from "react";
import { ActionForm, type FieldSpec } from "./form";
import { Alert, Button, LinkButton } from "./ui";
import { api } from "@/lib/client";
import { useRouter } from "next/navigation";

/** Reads a one-time token from the address, then removes it so it is not left in history or shared by accident. */
function useToken(): string | null | undefined {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token");
    setToken((known) => known ?? t);
    if (t) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  return token;
}
export function ResetPassword() {
  const token = useToken();
  if (token === undefined) return null;
  if (!token) return <><Alert tone="warn">This page needs the link from your email. Links work once and expire after 30 minutes.</Alert><LinkButton href="/forgot-password" className="mt-4 w-full">Send a new link</LinkButton></>;
  const fields: FieldSpec[] = [{ name: "password", label: "New password", type: "password", autoComplete: "new-password", hint: "At least 12 characters, with upper and lower case letters and a number" }, { name: "confirmPassword", label: "Confirm new password", type: "password", autoComplete: "new-password" }];
  return <ActionForm action="/auth/reset-password" fields={fields} extra={{ token }} submit="Save new password" wideSubmit success="Your password has been changed. You can now sign in." footer={<LinkButton href="/login" variant="ghost" className="w-full">Go to sign in</LinkButton>} />;
}
/** Asks for a click before spending the link, because mail scanners open links automatically. */
export function ContinueRegistration({ resume }: { resume: ReactNode }) {
  const token = useToken();
  const router = useRouter();
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  if (token === undefined) return null;
  if (!token || state.error) return <>{state.error && <Alert tone="bad" live className="mb-5">{state.error}</Alert>}{resume}</>;
  return (
    <>
      <p>Your email address will be verified and you will carry on where you stopped.</p>
      <Button size="lg" className="mt-5 w-full" loading={state.busy} onClick={async () => {
        setState({ busy: true });
        try { await api("POST", "/auth/verify-email", { token }); router.replace("/onboarding"); router.refresh(); } catch (e) { setState({ error: (e as Error).message }); }
      }}>Continue Registration</Button>
    </>
  );
}
interface Invite { guarantor: string; customer: string; product: string; amount: string; term: string }
export function GuarantorResponse() {
  const token = useToken();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [state, setState] = useState<{ error?: string; done?: string; busy?: boolean; agreed?: boolean }>({});
  useEffect(() => { if (token) api<Invite & Record<string, unknown>>("POST", "/guarantor/invitation", { token }).then(setInvite, (e: Error) => setState({ error: e.message })); }, [token]);
  const respond = async (accept: boolean) => {
    setState((s) => ({ ...s, busy: true, error: undefined }));
    try { await api("POST", "/guarantor/respond", { token, accept, understood: Boolean(state.agreed) }); setState({ done: accept ? "You have agreed to be a guarantor. We have recorded your response." : "You have declined. You have no obligation." }); } catch (e) { setState((s) => ({ ...s, busy: false, error: (e as Error).message })); }
  };
  if (state.done) return <Alert tone="good" live>{state.done}</Alert>;
  if (token === null) return <Alert tone="warn">Open the link in your invitation email to respond.</Alert>;
  if (!invite) return state.error ? <Alert tone="bad" live>{state.error} It may have expired or already been answered.</Alert> : <p>Loading your invitation</p>;
  return (
    <div className="space-y-5">
      {state.error && <Alert tone="bad" live>{state.error}</Alert>}
      <p>Hello {invite.guarantor}. <strong className="text-ink">{invite.customer}</strong> has applied for {invite.amount} over {invite.term} ({invite.product}) and proposed you as a guarantor.</p>
      <div className="rounded-xl bg-mist p-4"><p className="font-semibold text-ink">What you would be agreeing to</p><ul className="mt-2 list-disc space-y-1.5 pl-5"><li>If the borrower does not repay, Paratus may ask you to pay what is owed.</li><li>This is a personal financial commitment. Consider independent advice first.</li><li>You are free to decline. We will not contact you again about it.</li></ul><p className="mt-3 text-sm text-muted">Draft wording, pending approval by Paratus legal.</p></div>
      <label className="flex items-start gap-3 text-ink"><input type="checkbox" className="mt-0.5 size-5" checked={Boolean(state.agreed)} onChange={(e) => setState((s) => ({ ...s, agreed: e.target.checked }))} />I have read and understood this obligation</label>
      <div className="flex flex-wrap gap-3"><Button loading={state.busy} disabled={!state.agreed} onClick={() => respond(true)}>I agree to be a guarantor</Button><Button variant="secondary" loading={state.busy} onClick={() => respond(false)}>Decline</Button></div>
    </div>
  );
}
