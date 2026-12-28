import type { Document } from "@/generated/prisma/client";
import { audit, type Actor } from "../audit";
import { sha256 } from "../crypto";
import { db, withTx, type Tx } from "../db";
import { AppError, badRequest, notFound, unavailable } from "../errors";
import { call } from "../integrations";
import { getFile, putFile } from "../storage";
import type { SessionUser } from "./auth";

export const DOCUMENT_CATEGORIES = { PROOF_OF_ADDRESS: "Proof of address", PAYSLIP: "Payslip", BANK_STATEMENT: "Bank statement", IDENTITY: "Identity document", EMPLOYMENT_LETTER: "Employment letter", COMPLAINT_EVIDENCE: "Complaint evidence", OTHER: "Other document" } as const;
export type DocumentCategory = keyof typeof DOCUMENT_CATEGORIES;
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** Type comes from the content, never the file name or the browser's claim. */
export function sniffMime(b: Buffer, category: string): string | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (category === "BANK_STATEMENT" && !b.includes(0) && /^[^\n]*date[^\n]*,/i.test(b.subarray(0, 400).toString("utf8"))) return "text/csv";
  return null;
}
const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "text/csv": "csv" };

export async function uploadDocument(customerId: string, category: DocumentCategory, filename: string, bytes: Buffer, actor: Actor): Promise<Document> {
  if (!bytes.length) throw badRequest("Choose a file to upload.", { file: "Choose a file" });
  if (bytes.length > MAX_UPLOAD_BYTES) throw new AppError(413, "FILE_TOO_LARGE", "Files can be up to 8 MB.", { file: "Choose a smaller file" });
  const mime = sniffMime(bytes, category);
  if (!mime) throw badRequest("This file type is not accepted.", { file: category === "BANK_STATEMENT" ? "Upload a PDF or CSV" : "Upload a PDF, JPG or PNG" });
  // Fails closed: an unscanned file is never stored.
  const scan = await call("malware", "scan", (p) => p.scan(bytes)).catch(() => { throw unavailable("We cannot accept files just now. Please try again shortly."); });
  if (!scan.clean) throw badRequest("This file could not be accepted. Please upload a different file.", { file: "File rejected by our security scan" });
  const check = await call("documents", "authenticate", (p) => p.authenticate({ category, mime, bytes })).catch(() => null);
  const storageKey = await putFile(bytes);
  const safe = filename.replace(/\.[^.]*$/, "").replace(/[^\w \-()]/g, "").trim().slice(0, 80) || "document";
  return withTx(async (tx) => {
    const d = await tx.document.create({ data: { customerId, category, filename: `${safe}.${EXT[mime]}`, mime, size: bytes.length, sha256: sha256(bytes), storageKey, scanStatus: "CLEAN", reviewStatus: check?.status === "PASSED" ? "ACCEPTED" : "PENDING" } });
    await audit(tx, actor, "document.uploaded", "document", d.id, { category, mime });
    return d;
  });
}
export async function storeGenerated(tx: Tx, customerId: string, filename: string, bytes: Buffer, storageKey: string): Promise<Document> {
  return tx.document.create({ data: { customerId, category: "AGREEMENT", filename, mime: "application/pdf", size: bytes.length, sha256: sha256(bytes), storageKey, scanStatus: "CLEAN", reviewStatus: "ACCEPTED", generated: true } });
}
/** Owners read their own files; staff need customer access. Both are logged. Anyone else sees "not found". */
export async function readDocument(id: string, u: SessionUser, ip: string): Promise<{ doc: Document; bytes: Buffer }> {
  const doc = await db.document.findUnique({ where: { id } });
  const allowed = doc && (u.kind === "STAFF" ? u.mfaPassed && u.permissions.has("customers.view") : doc.customerId === u.customerId);
  if (!allowed) throw notFound("That document");
  await db.documentAccessLog.create({ data: { documentId: id, userId: u.id, ip } });
  const bytes = await getFile(doc.storageKey);
  if (sha256(bytes) !== doc.sha256) throw new Error(`Document ${id} failed its integrity check`);
  return { doc, bytes };
}
