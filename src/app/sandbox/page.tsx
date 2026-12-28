import { notFound } from "next/navigation";
import { ActionForm } from "@/components/form";
import { AutoRefresh } from "@/components/auto-refresh";
import { Card, CardTitle, PageHeader, Table } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { showDate, showTime } from "@/lib/format";
import { decrypt, totpAt, totpStep } from "@/server/crypto";
import { db } from "@/server/db";
import { FAULTS, PERSONAS } from "@/server/integrations/mock/personas";
import { sandboxOn } from "@/server/page";

export default async function Sandbox() {
  if (!sandboxOn()) notFound();
  const [messages, staff] = await Promise.all([db.sandboxMessage.findMany({ orderBy: { createdAt: "desc" }, take: 25 }), db.user.findMany({ where: { kind: "STAFF", status: "ACTIVE", totpSecretEnc: { not: null } }, orderBy: { email: "asc" }, take: 40 })]);
  return (
    <div className="space-y-6">
      <PageHeader title="Test tools">Everything here is fictional. These tools exist only in demo environments and the production build refuses to start with them on.</PageHeader>
      <Card>
        <CardTitle note="Use each person's details exactly. The bank for every test account is any bank in the list.">Test identities</CardTitle>
        <Table caption="Test identities" rows={PERSONAS.map((p) => ({ ...p, id: p.bvn }))} columns={[
          { label: "What it shows", cell: (p) => <span className="block min-w-52 whitespace-normal">{p.scenario}</span> }, { label: "Name", cell: (p) => `${p.firstName} ${p.middleName} ${p.lastName}` }, { label: "Born", cell: (p) => showDate(p.dateOfBirth) }, { label: "BVN", cell: (p) => p.bvn }, { label: "NIN", cell: (p) => p.nin }, { label: "Phone", cell: (p) => p.phone.replace("+234", "0") }, { label: "Account", cell: (p) => p.accountNumber }, { label: "Salary", cell: (p) => formatNaira(p.salary) }, { label: "Employer", cell: (p) => p.employer },
        ]} />
        <p className="mt-4 text-[15px]">To simulate provider faults, use one of these BVNs: {Object.entries(FAULTS).map(([k, f], i) => <span key={k}>{i > 0 && ", "}<code className="break-all text-ink">{k}</code> ({f.label.toLowerCase()})</span>)}. Any BVN, NIN or account number starting 0009 accepts whatever name you type.</p>
      </Card>
      <div id="messages" className="scroll-mt-6"><Card>
        <CardTitle note="Text messages and emails the platform would have sent, newest first. Refreshes by itself.">Inbox</CardTitle>
        <AutoRefresh seconds={5} />
        {messages.length ? <ul className="divide-y divide-line">{messages.map((m) => <li key={m.id} className="py-4"><p className="flex flex-wrap justify-between gap-x-4 text-sm text-muted"><span>{m.channel === "SMS" ? "Text" : "Email"} to {m.destination}</span><time>{showTime(m.createdAt)}</time></p>{m.subject && <p className="mt-1 font-semibold text-ink">{m.subject}</p>}<p className="mt-1 whitespace-pre-wrap break-words text-[15px]">{m.body.split(/(https?:\/\/\S+)/).map((x, i) => (i % 2 ? <a key={i} href={x} className="font-medium text-brand underline">{x.length > 70 ? `${x.slice(0, 70)}...` : x}</a> : x))}</p></li>)}</ul> : <p>No messages yet.</p>}
      </Card></div>
      <div className="grid gap-6 *:min-w-0 lg:grid-cols-2">
        <Card>
          <CardTitle note="Each code works once and changes every 30 seconds. Passwords are in the .demo-credentials.md file created by the seed.">Staff authenticator codes</CardTitle>
          <Table caption="Staff authenticator codes" empty="Run the demo seed to create staff" rows={staff} columns={[{ label: "Staff account", cell: (u) => u.email }, { label: "Code now", cell: (u) => <code className="font-semibold text-ink">{totpAt(decrypt(u.totpSecretEnc!, "totp"), totpStep())}</code> }]} />
        </Card>
        <Card>
          <CardTitle note="Credits a repayment account number shown on a loan's payment page.">Send a test bank transfer</CardTitle>
          <ActionForm action="/sandbox/transfer" submit="Send transfer" success="Transfer delivered. The loan balance has been updated." resetAfter fields={[{ name: "accountNumber", label: "Repayment account number", type: "digits", max: 10 }, { name: "amount", label: "Amount", type: "money" }]} />
        </Card>
      </div>
    </div>
  );
}
