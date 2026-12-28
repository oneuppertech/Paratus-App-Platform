import type { Metadata } from "next";
import { Prose } from "@/components/site";
import { TextLink } from "@/components/ui";
import { getSetting } from "@/server/settings";

export const metadata: Metadata = { title: "Complaints" };
export default async function Complaints() {
  const [c, s] = await Promise.all([getSetting("company"), getSetting("service")]);
  return (
    <Prose title="How to complain" intro="If something has gone wrong, we want to know and put it right.">
      <h2>Tell us</h2><p>Customers can <TextLink href="/dashboard/complaints">make and track a complaint</TextLink> in the dashboard. You can also call {c.supportPhone}, email {c.supportEmail} or <TextLink href="/contact">send a message</TextLink>.</p>
      <h2>What happens next</h2><ul><li>You receive a reference straight away.</li><li>We investigate and aim to respond within {s.complaintDays} days, or {s.urgentComplaintDays} days for urgent matters such as an unauthorised transaction.</li><li>If you are unhappy with our answer, you can reopen the complaint.</li></ul>
      <h2>If we cannot agree</h2><p>Escalation contact: {c.complaintEscalation}</p><p>Regulator contact: {c.regulatorContact}</p>
    </Prose>
  );
}
