import type { Metadata } from "next";
import { ProductCard } from "@/components/product-card";
import { TextLink } from "@/components/ui";
import { activeProducts } from "@/server/services/catalog";

export const metadata: Metadata = { title: "Loan products" };
export default async function Products() {
  return (
    <div className="bg-mist"><div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
      <h1 className="display text-5xl">Loan products</h1>
      <p className="mb-8 mt-3 max-w-2xl text-lg">Every figure you need to compare them. Not sure what fits? <TextLink href="/eligibility">Check your eligibility</TextLink> first.</p>
      <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">{(await activeProducts()).map((p) => <ProductCard key={p.id} {...p} href="/register" />)}</div>
    </div></div>
  );
}
