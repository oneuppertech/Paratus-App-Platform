"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Button } from "./ui";

export function VerifyChain() {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false);
  return <span className="flex flex-wrap items-center gap-3"><span role="status" className="text-[15px] text-ink">{text}</span><Button variant="secondary" disabled={busy} onClick={async () => { setBusy(true); try { const r = await api<{ ok: boolean; checked: number; brokenAt: number | null }>("POST", "/admin/audit-logs/verify"); setText(r.ok ? `All ${r.checked.toLocaleString("en-NG")} entries are intact.` : `Entry ${r.brokenAt} has been altered. Report this now.`); } catch (e) { setText((e as Error).message); } setBusy(false); }}>{busy ? "Checking" : "Check integrity"}</Button></span>;
}
