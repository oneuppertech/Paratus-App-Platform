"use client";
import { Activity, Banknote, Bell, BookOpen, Calculator, ChartNoAxesCombined, ClipboardCheck, CreditCard, FileText, Gauge, Handshake, HandCoins, History, House, KeyRound, Landmark, LifeBuoy, ListChecks, LogOut, Menu, MessageSquareWarning, Package, Plug, ScrollText, Settings, ShieldAlert, ShieldCheck, SlidersHorizontal, UserRound, Users, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { api } from "@/lib/client";
import { cn, Logo } from "./ui";

const ICONS = { activity: Activity, banknote: Banknote, bell: Bell, book: BookOpen, calculator: Calculator, chart: ChartNoAxesCombined, check: ClipboardCheck, card: CreditCard, file: FileText, gauge: Gauge, handshake: Handshake, coins: HandCoins, history: History, house: House, key: KeyRound, landmark: Landmark, life: LifeBuoy, list: ListChecks, complaint: MessageSquareWarning, package: Package, plug: Plug, scroll: ScrollText, settings: Settings, alert: ShieldAlert, shield: ShieldCheck, sliders: SlidersHorizontal, user: UserRound, users: Users } satisfies Record<string, LucideIcon>;
export interface NavItem { href: string; label: string; icon: keyof typeof ICONS; count?: number }
export interface NavGroup { title?: string; items: NavItem[] }

/** Signed-in layout: sidebar on wide screens, drawer on phones. */
export function Shell({ home, groups, name, note, signOutTo, children, dark }: { home: string; groups: NavGroup[]; name: string; note: string; signOutTo: string; children: ReactNode; dark?: boolean }) {
  const path = usePathname();
  const router = useRouter();
  const drawer = useRef<HTMLDialogElement>(null);
  useEffect(() => { drawer.current?.close(); }, [path]);
  const signOut = async () => { await api("POST", "/auth/logout").catch(() => undefined); sessionStorage.clear(); router.replace(signOutTo); router.refresh(); };
  const nav = (
    <nav aria-label="Account" className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4">
      {groups.map((g, i) => (
        <div key={g.title ?? i}>
          {g.title && <p className={cn("mb-1 px-3 text-[13px] font-medium", dark ? "text-white/55" : "text-muted")}>{g.title}</p>}
          <ul className="space-y-0.5">{g.items.map((it) => {
            const Icon = ICONS[it.icon];
            const on = it.href === home ? path === home : path === it.href || path.startsWith(`${it.href}/`);
            return <li key={it.href}><Link href={it.href} aria-current={on ? "page" : undefined} className={cn("flex min-h-10 items-center gap-3 rounded-lg px-3 text-[15px]", dark ? (on ? "bg-white/12 font-semibold text-white" : "text-white/75 hover:bg-white/8 hover:text-white") : on ? "bg-brand-soft font-semibold text-brand" : "text-body hover:bg-mist hover:text-ink")}><Icon aria-hidden className="size-[18px] shrink-0" />{it.label}{Boolean(it.count) && <span className="tnum ml-auto rounded-full bg-brand px-2 text-xs font-semibold leading-5 text-white">{it.count! > 99 ? "99+" : it.count}</span>}</Link></li>;
          })}</ul>
        </div>
      ))}
      <button type="button" onClick={signOut} className={cn("mt-auto flex min-h-10 items-center gap-3 rounded-lg px-3 text-left text-[15px]", dark ? "text-white/75 hover:bg-white/8 hover:text-white" : "text-body hover:bg-mist hover:text-ink")}><LogOut aria-hidden className="size-[18px]" />Sign Out</button>
    </nav>
  );
  const who = <div className={cn("border-t px-6 py-4", dark ? "border-white/12" : "border-line")}><p className={cn("truncate font-medium", dark ? "text-white" : "text-ink")}>{name}</p><p className={cn("truncate text-sm", dark ? "text-white/60" : "text-muted")}>{note}</p></div>;
  const bg = dark ? "bg-ink" : "bg-white";
  return (
    <div className="flex flex-1 items-stretch">
      <aside className={cn("no-print sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r lg:flex", bg, dark ? "border-ink" : "border-line")}><div className="px-6 py-6"><Link href={home} aria-label="Home"><Logo dark={dark} className="h-7" /></Link></div>{nav}{who}</aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className={cn("no-print flex h-16 items-center justify-between border-b px-4 lg:hidden", bg, dark ? "border-ink" : "border-line")}><Link href={home} aria-label="Home"><Logo dark={dark} className="h-6" /></Link><button type="button" aria-label="Open menu" onClick={() => drawer.current?.showModal()} className={cn("grid size-11 place-items-center rounded-lg", dark ? "text-white" : "text-ink")}><Menu aria-hidden className="size-6" /></button></header>
        <dialog ref={drawer} aria-label="Menu" onClick={(e) => { if (e.target === drawer.current) drawer.current?.close(); }} className={cn("m-0 h-dvh max-h-none w-72 max-w-[85vw] p-0 backdrop:bg-ink/50", bg)}><div className="flex h-full flex-col"><div className="flex items-center justify-between px-6 py-4"><Logo dark={dark} className="h-6" /><button type="button" aria-label="Close menu" onClick={() => drawer.current?.close()} className={cn("grid size-11 place-items-center", dark ? "text-white" : "text-ink")}><X aria-hidden className="size-6" /></button></div>{nav}{who}</div></dialog>
        <main id="main" className="w-full min-w-0 flex-1 bg-mist px-4 py-6 sm:px-8 sm:py-9"><div className={cn("mx-auto", dark ? "max-w-[84rem]" : "max-w-5xl")}>{children}</div></main>
      </div>
    </div>
  );
}
