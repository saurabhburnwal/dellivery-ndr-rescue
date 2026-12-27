import { useLayoutEffect, useRef } from "react";
import { BellOff, Check, CircleCheck, MessageCircle, Package, PackageX, RotateCcw } from "lucide-react";
import type { Lang } from "@/lib/agent/types";
import { formatIstDate } from "@/lib/agent/policy";
import { slotLabel } from "@/lib/agent/templates";
import { labels } from "./labels";
import { clockTime, dayLabel, finalState, type Chat } from "./model";

function RescueMark() {
  return (
    <>
      <svg aria-hidden width="96" height="24" className="parcel-route absolute top-5 right-1/2 opacity-0">
        <circle cx="8" cy="12" r="3" fill="currentColor" />
        <path d="M16 12H64" stroke="currentColor" strokeWidth="2" strokeDasharray="3 5" strokeLinecap="round" />
      </svg>
      <Package aria-hidden size={28} className="parcel-travel absolute rounded-lg bg-accent-soft p-1 text-on-accent-soft opacity-0" />
      <svg aria-hidden viewBox="0 0 64 64" className="size-full" fill="none" stroke="currentColor" strokeLinecap="round">
        <circle className="rescue-circle" cx="32" cy="32" r="30" transform="rotate(-90 32 32)"
          strokeWidth="3" pathLength="1" strokeDasharray="1" />
        <path className="rescue-check" d="m19 32 9 9 17-18" strokeWidth="5" strokeLinejoin="round" pathLength="1" strokeDasharray="1" />
      </svg>
    </>
  );
}

const icons = {
  reattempt: RescueMark, address_update: RescueMark, prepaid: RescueMark, opt_out: BellOff,
  rto: RotateCcw, closed: MessageCircle, resolved: CircleCheck,
};

type Props = {
  chat: Chat;
  lang: Lang;
  outcome: NonNullable<ReturnType<typeof finalState>>;
  back: () => void;
};

export function Summary({ chat, lang, outcome, back }: Props) {
  const { conversation, messages } = chat;
  const t = labels[lang];
  const Icon = icons[outcome];
  const schedule = outcome === "reattempt" && conversation.scheduled;
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const parent = panel.current?.parentElement;
    if (!parent || parent.dataset.openChat !== conversation.id) return;
    delete parent.dataset.openChat;
    if (Icon === RescueMark) panel.current?.classList.add("rescued");
  }, [conversation.id, Icon]);

  const steps = [
    { label: t.failed, time: conversation.attemptedAt, icon: PackageX, style: "bg-danger-soft text-on-danger-soft" },
    ...(messages.length > 1 ? [
      { label: t.contacted, time: messages[0].createdAt, icon: MessageCircle, style: "bg-surface-low text-primary" },
    ] : []),
    { label: t[outcome], time: undefined, icon: Check, style: "bg-primary text-on-primary" },
  ];

  return (
    <>
      <div ref={panel} role="region" tabIndex={0} aria-label={t.details} className="relative flex-1 space-y-4 overflow-y-auto px-4 py-6">
        <section role="status" className="card flex flex-col items-center gap-3 p-6 text-center">
          <div className="relative grid size-16 place-items-center rounded-full bg-primary-soft text-primary">
            <Icon size={32} strokeWidth={2.3} />
          </div>
          <h2 className="text-lg leading-6 font-semibold tracking-[-.2px]">{t[outcome]}</h2>
          {schedule && <dl className="grid w-full grid-cols-2 gap-2 pt-1 text-left">
            <div className="rounded-xl border border-line bg-surface-low p-3">
              <dt className="text-xs font-medium text-ink-muted">{t.date}</dt>
              <dd className="mt-1 font-semibold tabular-nums">{dayLabel(schedule.date, lang, true)}</dd>
            </div>
            <div className="rounded-xl border border-accent bg-accent-soft p-3 text-on-accent-soft">
              <dt className="text-xs font-medium">{t.slot}</dt>
              <dd className="mt-1 font-semibold first-letter:uppercase">{slotLabel(lang, schedule.slot)}</dd>
            </div>
          </dl>}
        </section>
        <section className="card p-4">
          <h3 className="mb-3 text-[15px] font-semibold">{t.timeline}</h3>
          <ol>
            {steps.map(({ label, time, icon: Step, style }, i) => (
              <li key={i} className="group flex gap-3">
                <div className="flex flex-col items-center">
                  <div className={`grid size-6 place-items-center rounded-full ${style}`}><Step size={14} /></div>
                  <span className="my-1 w-0.5 flex-1 bg-line group-last:hidden" />
                </div>
                <div className="pb-4 group-last:pb-0">
                  <p className="font-semibold group-last:text-primary">{i + 1}. {label}</p>
                  {time && <time dateTime={time} className="mt-1 block text-[13px] text-ink-muted tabular-nums">
                    {dayLabel(formatIstDate(new Date(time)), lang)}, {clockTime(time)}
                  </time>}
                </div>
              </li>
            ))}
          </ol>
        </section>
        <button type="button" onClick={back} className="w-full rounded-full border border-line bg-card px-4 font-semibold hover:bg-surface-low">
          {t.back}
        </button>
      </div>
      <footer className="dock relative border-t border-line bg-card px-4 pt-3 text-center text-xs font-medium text-ink-muted">
        {outcome === "opt_out" ? t.opt_out : t.stop}
      </footer>
    </>
  );
}
