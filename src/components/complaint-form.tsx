"use client";
import { useState } from "react";
import { COMPLAINT_CATEGORIES } from "@/lib/schemas";
import { ActionForm, optionsOf } from "./form";
import { Upload } from "./onboarding";

export function ComplaintForm() {
  const [documentId, setDocument] = useState<string>();
  return (
    <ActionForm action="/complaints" schema="complaintSchema" submit="Submit complaint" extra={documentId ? { documentId } : undefined} after={async (r) => `/dashboard/complaints/${r.id}`} fields={[{ name: "category", label: "What is it about?", type: "select", options: optionsOf(COMPLAINT_CATEGORIES) }, { name: "description", label: "What happened?", type: "textarea", rows: 6, hint: "Include dates and amounts if you can. Please leave out passwords and codes" }]}>
      <div><p className="mb-1.5 text-[15px] font-medium text-ink">Evidence <span className="font-normal text-muted">(optional)</span></p><Upload categories={[]} fixed="COMPLAINT_EVIDENCE" label="Add a file" onDone={setDocument} /></div>
    </ActionForm>
  );
}
