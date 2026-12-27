import { CircleAlert, CircleCheck, Package } from "lucide-react";
import type { ReactNode } from "react";
import type { ConversationStatus } from "@/lib/db/schema";
import { statuses } from "./data";

const button = "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-[13px]/[18px] font-medium transition-colors duration-120 disabled:bg-surface-low disabled:text-ink-muted";
export const primary = button + " bg-primary text-on-primary enabled:hover:bg-on-primary-soft";
export const secondary = button + " border border-line bg-card text-ink enabled:hover:bg-surface-low";
export const field = "w-full min-w-0 rounded-lg border border-line bg-card px-3 py-2 text-sm font-normal focus:border-primary";
export const tag = "rounded-lg bg-surface px-2 py-1 text-xs/[14px] font-semibold text-ink-muted";
export const card = "rounded-xl border border-line bg-card p-4 sm:p-6";
export const subtitle = "mt-1 text-[13px]/[18px] text-ink-muted";

export function Logo({ large = false }) {
  return (
    <span className={`relative grid shrink-0 place-items-center bg-primary text-on-primary ${large ? "size-10 rounded-xl" : "size-8 rounded-lg"}`}>
      <Package size={large ? 21 : 18} aria-hidden />
      <span className="absolute top-[26%] right-[29%] size-1.5 rounded-full bg-accent" />
    </span>
  );
}

export function PageHeader({ title, description, children }: {
  title: string; description: string; children?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line bg-card p-4 sm:px-8 sm:py-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-ink-muted">{description}</p>
      </div>
      {children}
    </header>
  );
}

export function Feedback({ error, success, retry }: { error?: string; success?: string; retry?: () => void }) {
  if (error) return (
    <div role="alert" className="flex items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-on-danger-soft">
      <CircleAlert size={16} className="shrink-0 text-danger" aria-hidden />
      <span>{error}</span>
      {retry && <button type="button" onClick={retry} className="ml-auto font-semibold underline">Retry</button>}
    </div>
  );
  if (success) return (
    <p role="status" className="flex items-center gap-2 rounded-lg bg-success-soft px-3 py-2 text-[13px] text-ink">
      <CircleCheck size={16} className="shrink-0 text-success" aria-hidden />{success}
    </p>
  );
  return null;
}

export function Notice({ children }: { children: ReactNode }) {
  return <p role="status" className="p-6 text-center text-sm text-ink-muted">{children}</p>;
}

export function Status({ value }: { value: ConversationStatus }) {
  const color = {
    active: "bg-primary-soft text-on-primary-soft",
    awaiting_confirmation: "bg-warning-soft text-on-warning-soft",
    handed_off: "bg-warning-soft text-on-warning-soft",
    resolved: "bg-success-soft text-success",
    rto: "bg-danger-soft text-on-danger-soft",
    opted_out: "bg-line text-ink-muted",
    closed: "bg-line text-ink-muted",
    no_reply: "bg-line text-ink-muted",
  }[value];
  return <span className={`rounded-full px-2 py-1 text-xs/[14px] font-semibold ${color}`}>{statuses[value]}</span>;
}

export function SwitchTrack({ checked, amber }: { checked: boolean; amber?: boolean }) {
  const color = checked ? (amber ? "bg-accent" : "bg-primary") : "bg-ink-muted/60";
  return (
    <span aria-hidden className={`block h-5 w-9 rounded-full p-0.5 transition-colors duration-120 ${color}`}>
      <span className={`block size-4 rounded-full bg-white shadow-sm transition-transform duration-120 ${checked ? "translate-x-4" : ""}`} />
    </span>
  );
}
