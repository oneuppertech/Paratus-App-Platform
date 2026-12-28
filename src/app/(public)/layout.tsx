import type { ReactNode } from "react";
import { DemoBanner, SiteFooter, SiteHeader } from "@/components/site";

export default function PublicLayout({ children }: { children: ReactNode }) {
  return <div className="flex min-h-dvh flex-col"><DemoBanner /><SiteHeader /><main id="main" className="flex-1 bg-white">{children}</main><SiteFooter /></div>;
}
