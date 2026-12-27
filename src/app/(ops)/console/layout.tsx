"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChartColumn, FlaskConical, LogOut, MessagesSquare, Store } from "lucide-react";
import { send, useAction } from "@/components/ops/api";
import { Feedback, Logo } from "@/components/ops/ui";
import { ThemeToggle } from "@/components/ThemeToggle";
import { MetricsProvider } from "@/components/ops/MetricsProvider";
import "@/components/ops/ops.css";

const links = [
  { href: "/console", label: "Conversations", icon: MessagesSquare },
  { href: "/console/metrics", label: "Metrics", icon: ChartColumn },
  { href: "/console/brands", label: "Brands", icon: Store },
  { href: "/console/demo", label: "Demo", icon: FlaskConical },
];

function Navigation() {
  const path = usePathname();
  const action = useAction();
  function logout() {
    action.run("logout", async () => {
      await send("/api/auth/logout");
      window.location.replace("/login");
    });
  }
  return (
    <>
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-line bg-card px-4 md:h-17 lg:px-7">
        <Link href="/" className="flex items-center gap-2.5 text-lg font-bold tracking-tight">
          <Logo /> Dellivery
          <span className="border-l border-line pl-2.5 text-[13px] font-medium tracking-normal text-ink-muted max-[360px]:hidden md:max-lg:hidden">NDR Rescue</span>
        </Link>
        <div className="flex items-center gap-1 text-ink-muted md:gap-3">
          <ThemeToggle className="grid size-9 place-items-center rounded-xl hover:bg-surface hover:text-primary" />
          <span className="hidden h-5 border-l border-line md:block" />
          <button aria-label="Log out" title="Log out" disabled={!!action.pending} onClick={logout}
            className="flex size-9 items-center justify-center gap-2 rounded-xl text-[13px] font-medium hover:bg-surface hover:text-ink lg:w-auto lg:px-2">
            <LogOut size={17} aria-hidden /> <span className="hidden lg:inline">{action.pending ? "Exiting…" : "Log out"}</span>
          </button>
        </div>
      </header>
      <Feedback error={action.error} />
      <nav aria-label="Primary" className="desk-nav order-last grid shrink-0 grid-cols-[1.55fr_1fr_1fr_1fr] bg-card text-ink-muted max-md:border-t max-md:border-line max-md:pb-[env(safe-area-inset-bottom)] md:absolute md:top-0 md:left-1/2 md:flex md:h-17 md:w-max md:-translate-x-1/2 md:gap-1 md:bg-transparent! lg:gap-4">
        {links.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={path === href ? "page" : undefined}
            className="relative flex flex-col items-center justify-center gap-1 px-1 whitespace-nowrap py-2.5 text-[11px] font-medium hover:text-primary aria-[current]:font-semibold aria-[current]:text-primary md:flex-row md:gap-2 md:px-2 md:text-sm lg:px-3">
            <Icon size={18} aria-hidden /> {label}
          </Link>
        ))}
      </nav>
    </>
  );
}

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <MetricsProvider>
      <div className="ops-ui desk relative flex h-dvh flex-col bg-surface font-sans text-sm text-ink">
        <Navigation />
        <main key={path} tabIndex={0} aria-label="Operations console" className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="page-in h-full">{children}</div>
        </main>
      </div>
    </MetricsProvider>
  );
}
