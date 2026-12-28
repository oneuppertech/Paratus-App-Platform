import { ActionForm } from "@/components/form";
import { ContinueRegistration } from "@/components/token";
import { Card, TextLink } from "@/components/ui";

export default function Continue() {
  return (
    <div className="mx-auto max-w-md">
      <h1 className="mb-5 text-[28px] font-semibold tracking-tight">Continue your registration</h1>
      <Card>
        <ContinueRegistration resume={<>
          <p className="mb-5">Enter the reference from your messages and the email you used. If they match, we will send a new secure link.</p>
          <ActionForm action="/onboarding/resume" submit="Email me a new link" wideSubmit success="If those details match an application, a new link is on its way." fields={[{ name: "reference", label: "Application reference", placeholder: "PTC-" }, { name: "email", label: "Email address", type: "email", autoComplete: "email" }]} />
          <p className="mt-5 text-[15px]">Already created a password? <TextLink href="/login">Sign in to continue</TextLink></p>
        </>} />
      </Card>
    </div>
  );
}
