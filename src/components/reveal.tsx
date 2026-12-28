"use client";
import { useState } from "react";
import { ActionDialog } from "./form";

/** Contact details stay hidden until a reason is recorded. Shown here only, never cached in the page. */
export function Reveal({ id }: { id: string }) {
  const [shown, setShown] = useState<{ phone?: string; email?: string }>();
  if (shown) return <span className="tnum text-[15px] text-ink">{shown.phone}{shown.email && `, ${shown.email}`}</span>;
  return <ActionDialog trigger="Reveal contact details" title="Reveal contact details" intro="Your reason is saved in the audit trail." look={{ variant: "secondary", size: "sm" }} action={`/admin/customers/${id}/reveal`} submit="Reveal" success="" onDone={(r) => setShown(r as { phone?: string; email?: string })} fields={[{ name: "reason", label: "Why do you need them?", type: "textarea", rows: 2 }]} />;
}
