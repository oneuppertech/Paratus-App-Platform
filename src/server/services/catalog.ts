import { creditPolicySchema, productConfigSchema, type ProductConfig } from "@/domain/config";
import { db, json, withTx } from "../db";
import { conflict, notFound } from "../errors";
import { audit, type Actor } from "../audit";
import type { z } from "zod";

export interface ActiveProduct { id: string; code: string; name: string; description: string; versionId: string; version: number; config: ProductConfig }

export async function activeProducts(): Promise<ActiveProduct[]> {
  const rows = await db.loanProduct.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" }, include: { versions: { where: { status: "ACTIVE" } } } });
  return rows.flatMap((p) => p.versions.map((v) => ({ id: p.id, code: p.code, name: p.name, description: p.description, versionId: v.id, version: v.version, config: productConfigSchema.parse(v.config) })));
}
export async function productByCode(code: string): Promise<ActiveProduct> {
  const p = (await activeProducts()).find((x) => x.code === code);
  if (!p) throw notFound("That loan product");
  return p;
}

/** Drafts the next product version. It takes effect only when a second person approves it. */
export async function draftProductVersion(actor: Actor, productId: string, i: { name: string; description: string; active: boolean; config: z.input<typeof productConfigSchema> }, propose: (versionId: string, summary: string) => Promise<unknown>) {
  const config = productConfigSchema.parse(i.config);
  const v = await withTx(async (tx) => {
    const product = await tx.loanProduct.findUnique({ where: { id: productId }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
    if (!product) throw notFound("That product");
    if (product.versions[0]?.status === "PENDING_APPROVAL") throw conflict("A change to this product is already waiting for approval.");
    const created = await tx.loanProductVersion.create({ data: { productId, version: (product.versions[0]?.version ?? 0) + 1, status: "PENDING_APPROVAL", config: json({ ...config }), createdById: actor.id } });
    await audit(tx, actor, "product.change_drafted", "loan_product", productId, { version: created.version });
    return { created, product };
  });
  return propose(v.created.id, `${v.product.code}: activate version ${v.created.version}`);
}
export async function draftPolicyVersion(actor: Actor, config: z.input<typeof creditPolicySchema>, propose: (versionId: string, summary: string) => Promise<unknown>) {
  const parsed = creditPolicySchema.parse(config);
  const v = await withTx(async (tx) => {
    const last = await tx.creditPolicyVersion.findFirst({ orderBy: { version: "desc" } });
    if (last?.status === "PENDING_APPROVAL") throw conflict("A credit policy change is already waiting for approval.");
    const created = await tx.creditPolicyVersion.create({ data: { version: (last?.version ?? 0) + 1, status: "PENDING_APPROVAL", config: json(parsed), createdById: actor.id } });
    await audit(tx, actor, "policy.change_drafted", "credit_policy", created.id, { version: created.version });
    return created;
  });
  return propose(v.id, `Credit policy: activate version ${v.version}`);
}
