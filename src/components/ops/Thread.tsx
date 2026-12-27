"use client";

import { useEffect, useRef } from "react";
import { Bot, Headset, Info, UserRound } from "lucide-react";
import { maskContact, type Message, time } from "./data";
import { Notice } from "./ui";

const roles = {
  agent: { label: "AI agent", Icon: Bot, bubble: "border border-line bg-card", badge: "bg-primary-soft text-on-primary-soft" },
  ops: { label: "Operator", Icon: Headset, bubble: "border border-accent/40 bg-warning-soft text-on-warning-soft", badge: "bg-warning-soft text-on-warning-soft" },
  customer: { label: "Customer", Icon: UserRound, bubble: "bg-primary text-on-primary", badge: "bg-line text-ink" },
  system: { label: "System", Icon: Info, bubble: "bg-line text-ink", badge: "bg-line text-ink-muted" },
};
const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export function Thread({ messages, phone }: { messages: Message[]; phone: string }) {
  const container = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const scroll = () => { if (follow.current) el.scrollTop = el.scrollHeight; };
    scroll();
    const observer = new ResizeObserver(scroll);
    observer.observe(el);
    return () => observer.disconnect();
  }, [messages.length]);

  return (
    <div role="log" aria-label="Chat messages" aria-live="polite" aria-relevant="additions" ref={container} tabIndex={0}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-surface p-4 xl:p-6"
      onScroll={e => {
        const el = e.currentTarget;
        if (el.clientHeight) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}>
      {!messages.length && <Notice>No messages yet.</Notice>}
      <ol className="mx-auto grid max-w-3xl gap-5">
        {messages.map(({ id, role, text, createdAt }, index) => {
          const { label, Icon, bubble, badge } = roles[role];
          const right = role === "customer";
          const date = day.format(new Date(createdAt));
          const newDay = !index || date !== day.format(new Date(messages[index - 1].createdAt));
          return (
            <li key={id} className="min-w-0">
              {newDay && <div className="mb-5 flex items-center gap-3 text-xs text-ink-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{date}</div>}
              <div className={`flex items-start gap-2.5 ${right ? "flex-row-reverse" : ""}`}>
                <span className={`grid size-8 shrink-0 place-items-center rounded-full ${badge}`}><Icon size={17} aria-hidden /></span>
                <div className={`flex min-w-0 max-w-[min(83%,31rem)] flex-col gap-1.5 ${right ? "items-end" : "items-start"}`}>
                  <div className={`flex items-center gap-2 text-xs ${right ? "flex-row-reverse" : ""}`}>
                    <span className="font-semibold">{label}</span>
                    <time className="text-ink-muted tabular-nums" dateTime={createdAt} title={new Date(createdAt).toLocaleString()}>{time(createdAt)}</time>
                  </div>
                  <p dir="auto" className={`max-w-full rounded-2xl px-4 py-3 text-[15px] leading-relaxed whitespace-pre-wrap shadow-xs ${right ? "rounded-tr-sm" : "rounded-tl-sm"} ${bubble}`}>
                    {maskContact(text, phone)}
                  </p>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
