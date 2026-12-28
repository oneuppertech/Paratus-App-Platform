import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { DemoBanner } from "@/components/site";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";

export const metadata: Metadata = { title: { default: "My account", template: "%s | Paratus" }, robots: { index: false } };
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { customer: c } = await requireCustomer();
  const unread = await db.notification.count({ where: { customerId: c.id, channel: "IN_APP", readAt: null } });
  return (
    <div className="flex min-h-dvh flex-col"><DemoBanner />
      <Shell home="/dashboard" name={`${c.firstName} ${c.lastName}`} note={c.reference} signOutTo="/login" groups={[
        { items: [{ href: "/dashboard", label: "Overview", icon: "house" }, { href: "/dashboard/apply", label: "Apply for Loan", icon: "coins" }, { href: "/dashboard/loans", label: "My Loans", icon: "banknote" }, { href: "/dashboard/repayments", label: "Repayment History", icon: "history" }, { href: "/dashboard/pay", label: "Make Payment", icon: "card" }, { href: "/dashboard/calculator", label: "Loan Calculator", icon: "calculator" }, { href: "/dashboard/documents", label: "Documents", icon: "file" }] },
        { title: "Account", items: [{ href: "/dashboard/profile", label: "Profile", icon: "user" }, { href: "/dashboard/security", label: "Security", icon: "key" }, { href: "/dashboard/notifications", label: "Notifications", icon: "bell", count: unread }, { href: "/dashboard/privacy", label: "Privacy and Consents", icon: "shield" }] },
        { title: "Help", items: [{ href: "/dashboard/support", label: "Support", icon: "life" }, { href: "/dashboard/complaints", label: "Complaints", icon: "complaint" }] },
      ]}>{children}</Shell>
    </div>
  );
}
