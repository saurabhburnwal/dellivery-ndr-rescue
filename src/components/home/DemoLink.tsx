"use client";

import { ArrowRight } from "lucide-react";
import { useState, type MouseEvent } from "react";
import { send } from "@/components/ops/api";
import { primary } from "@/components/ops/ui";

export type Access = {
  signedIn: boolean;
  login?: { email: string; password: string };
};

export function DemoLink({ signedIn, login, destination }: Access & { destination: string }) {
  const [pending, setPending] = useState(false);
  const href = signedIn ? destination : "/login?next=demo";

  async function open(event: MouseEvent<HTMLAnchorElement>) {
    if (!login || event.defaultPrevented || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (pending) return;
    setPending(true);
    const { email, password } = login;
    try {
      await send("/api/auth/login", { email, password });
    } catch {
      window.location.assign(href);
      return;
    }
    window.location.assign(destination);
  }

  return (
    <a className={primary + " min-h-12 min-w-36 flex-1 hover:bg-on-primary-soft"}
      href={href} onClick={login ? open : undefined} aria-busy={pending}>
      {pending ? "Signing in…" : "Try the demo"} <ArrowRight size={17} aria-hidden />
    </a>
  );
}
