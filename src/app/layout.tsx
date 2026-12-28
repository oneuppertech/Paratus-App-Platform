import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Paratus | Know what you can afford before you borrow", template: "%s | Paratus" },
  description: "Check what you could comfortably repay, then apply for a loan from Paratus. No account and no credit check needed to get an indicative figure.",
  icons: { icon: "/mark.svg" },
};
export const viewport: Viewport = { themeColor: "#a40000", width: "device-width", initialScale: 1 };
/** Every page is rendered per request so that it carries a fresh script nonce. */
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-NG">
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-ink focus:px-4 focus:py-3 focus:text-white">Skip to main content</a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
