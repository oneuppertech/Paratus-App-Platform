"use client";
import { ActionDialog, optionsOf } from "./form";

type Event = { id: string; type: string; body: string; by: string; at: string; promise: string };
export function CollectionDialog({ id, name, canEdit, actions, events }: { id: string; name: string; canEdit: boolean; actions: Record<string, string>; events: Event[] }) {
  const log = events.length ? <span className="mt-2 block space-y-2">{events.map((e) => <span key={e.id} className="block rounded-lg bg-mist p-3 text-sm"><span className="font-medium text-ink">{actions[e.type] ?? e.type}</span>, {e.at}, {e.by}{e.promise && `. Promised ${e.promise}`}<br />{e.body}</span>)}</span> : "No activity recorded yet.";
  if (!canEdit) return null;
  return <ActionDialog trigger="Work case" title={name} intro={log} look={{ size: "sm", variant: "secondary" }} action={`/admin/collections/${id}`} submit="Save" fields={[{ name: "action", label: "Action", type: "select", options: optionsOf(actions) }, { name: "amount", label: "Amount promised", type: "money", when: { field: "action", is: "PROMISE" } }, { name: "date", label: "Promised for", type: "date", when: { field: "action", is: "PROMISE" } }, { name: "body", label: "Notes", type: "textarea", rows: 3 }, { name: "nextAction", label: "Next step", optional: true, half: true }, { name: "nextActionAt", label: "On", type: "date", optional: true, half: true }]} />;
}
