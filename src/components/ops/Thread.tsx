"use client";

import { useEffect, useRef } from "react";
import { maskContact, type Message, time } from "./data";
import { Notice } from "./ui";

const roles = {
  agent: { label: "AI Agent", bubble: "border border-line bg-card", badge: "bg-surface-low text-on-primary-soft" },
  ops: { label: "Ops", bubble: "border border-accent/60 bg-warning-soft text-on-warning-soft", badge: "bg-warning-soft text-on-warning-soft" },
  customer: { label: "Customer", bubble: "bg-primary text-on-primary", badge: "text-ink-muted" },
  system: { label: "System", bubble: "bg-line text-ink", badge: "text-ink-muted" },
};

export function Thread({ messages, phone }: { messages: Message[]; phone: string }) {
  const container = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const el = container.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  return (
    <div role="log" aria-label="Chat messages" aria-live="polite" aria-relevant="additions" ref={container} tabIndex={0}
      className="min-h-0 flex-1 overflow-y-auto bg-surface p-4 xl:p-6"
      onScroll={e => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}>
      {!messages.length && <Notice>No messages yet.</Notice>}
      <ol className="flex flex-col gap-4">
        {messages.map(({ id, role, text, createdAt }) => {
          const { label, bubble, badge } = roles[role];
          const right = role === "customer" || role === "ops";
          return (
            <li key={id} className={`flex max-w-[min(100%,32rem)] flex-col gap-1 ${right ? "items-end self-end" : "items-start"}`}>
              <div className={`flex items-center gap-1 text-xs ${right ? "flex-row-reverse" : ""}`}>
                <span className={`rounded px-1 py-0.5 font-semibold ${badge}`}>{label}</span>
                <time className="font-mono text-ink-muted" dateTime={createdAt} title={new Date(createdAt).toLocaleString()}>
                  {time(createdAt)}
                </time>
              </div>
              <p dir="auto" className={`max-w-full rounded-xl p-3 whitespace-pre-wrap ${bubble}`}>{maskContact(text, phone)}</p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
