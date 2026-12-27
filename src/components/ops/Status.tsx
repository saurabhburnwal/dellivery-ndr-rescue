"use client";

import { useState } from "react";
import type { ConversationStatus } from "@/lib/db/schema";
import { statuses } from "./data";

export function Status({ value }: { value: ConversationStatus }) {
  // Only a change that happens while someone is watching gets attention.
  const [first] = useState(value);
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
  return <span key={value} className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs/[15px] font-semibold ${color} ${value === first ? "" : "status-new"}`}><span aria-hidden className="size-1.5 rounded-full bg-current" />{statuses[value]}</span>;
}
