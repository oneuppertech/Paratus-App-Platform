import { notFound } from "next/navigation";
import { ActionButton } from "@/components/form";
import { Alert, Card, LinkButton } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { db } from "@/server/db";
import { sandboxOn } from "@/server/page";

export default async function Checkout({ params }: { params: Promise<{ ref: string }> }) {
  if (!sandboxOn()) notFound();
  const { ref } = await params;
  const t = await db.sandboxTransaction.findUnique({ where: { ref } });
  if (!t || t.kind !== "PAYMENT") notFound();
  return (
    <div className="mx-auto max-w-md"><Card className="space-y-5">
      <div><p className="text-sm text-muted">Mock payment page</p><h1 className="tnum mt-1 text-4xl font-semibold tracking-tight">{formatNaira(Number(t.amountKobo))}</h1></div>
      {t.status === "PROCESSING" ? <><p>This stands in for your payment provider's secure page. Choose what the bank should answer. No card details are needed.</p><div className="flex flex-wrap gap-3"><ActionButton action={`/sandbox/checkout/${ref}`} body={{ outcome: "SUCCESSFUL" }}>Approve payment</ActionButton><ActionButton action={`/sandbox/checkout/${ref}`} body={{ outcome: "FAILED" }} variant="secondary">Decline payment</ActionButton></div></> : <><Alert tone="info">This payment has already been answered.</Alert><LinkButton href="/dashboard">Return to Paratus</LinkButton></>}
    </Card></div>
  );
}
