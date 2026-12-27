"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChartColumn, FlaskConical, LogOut, MessagesSquare, Store } from "lucide-react";
import { send, useAction } from "@/components/ops/api";
import { Feedback, Logo } from "@/components/ops/ui";
import { ThemeToggle } from "@/components/ThemeToggle";
import { MetricsProvider, useMetrics } from "@/components/ops/Metrics";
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
  const active = useMetrics().data?.byStatus.active;
  function logout() {
    action.run("logout", async () => {
      await send("/api/auth/logout");
      window.location.replace("/login");
    });
  }
  const item = "flex min-h-11 flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 font-medium transition-colors duration-120 md:min-h-9 md:flex-row md:justify-start md:gap-2 md:px-2 xl:gap-3 xl:px-3";
  return (
    <aside className="order-last shrink-0 border-line bg-card text-[11px] text-ink-muted max-md:border-t max-md:pb-[env(safe-area-inset-bottom)] md:order-first md:flex md:w-44 md:flex-col md:border-r md:text-[13px]/[18px] lg:w-50 xl:w-[220px]">
      <Link href="/" className="hidden items-center gap-3 border-b border-line p-4 md:flex">
        <Logo />
        <span className="text-xs font-semibold">
          <span className="block text-sm/[16px] text-ink">Dellivery</span>NDR Rescue
        </span>
      </Link>
      <Feedback error={action.error} />
      <nav aria-label="Primary" className="grid grid-cols-[1.7fr_1fr_1fr_1fr_1fr_1fr] p-1 md:flex md:flex-1 md:flex-col md:gap-1 md:p-2 xl:p-3">
        {links.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={path === href ? "page" : undefined}
            className={`${item} ${path === href ? "nav-current bg-surface-low text-on-primary-soft" : "hover:bg-surface"}`}>
            <Icon size={18} aria-hidden /> {label}
            {href === "/console" && active !== undefined && (
              <span title="Active conversations" className="ml-auto hidden rounded-full bg-primary px-2 py-1 text-xs/[14px] font-semibold text-on-primary tabular-nums xl:inline">
                {active}<span className="sr-only"> active</span>
              </span>
            )}
          </Link>
        ))}
        <div className="contents md:mt-auto md:block md:border-t md:border-line md:pt-2">
          <ThemeToggle className={item + " w-full hover:bg-surface"}>
            <span className="hidden dark:inline">Light<span className="max-md:hidden"> theme</span></span>
            <span className="dark:hidden">Dark<span className="max-md:hidden"> theme</span></span>
          </ThemeToggle>
          <button onClick={logout} disabled={!!action.pending} className={item + " w-full hover:bg-surface"}>
            <LogOut size={18} aria-hidden /> {action.pending ? "Exiting…" : "Log out"}
          </button>
        </div>
      </nav>
    </aside>
  );
}

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <MetricsProvider>
      <div className="ops-ui flex h-dvh flex-col font-sans text-sm md:flex-row">
        <Navigation />
        <main tabIndex={0} aria-label="Operations console" className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div key={usePathname()} className="page-in h-full">{children}</div>
        </main>
      </div>
    </MetricsProvider>
  );
}
