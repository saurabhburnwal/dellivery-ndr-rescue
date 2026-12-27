import { BellOff, CalendarCheck, Check, CircleCheck, Link2, MapPinCheck, MessageCircle, PackageX, RotateCcw } from "lucide-react";
import type { Lang } from "@/lib/agent/types";
import { formatIstDate } from "@/lib/agent/policy";
import { slotLabel } from "@/lib/agent/templates";
import { labels } from "./labels";
import { amountFor, clockTime, dayLabel, displayText, finalState, lastAgent, scheduledSlot, type Chat } from "./model";

const icons = {
  reattempt: CalendarCheck, address_update: MapPinCheck, prepaid: Link2, opt_out: BellOff,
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
  const last = lastAgent(messages);
  const schedule = outcome === "reattempt" && last && scheduledSlot(last.text);
  const amount = amountFor(chat);
  const steps = [
    { label: t.failed, time: conversation.attemptedAt, icon: PackageX, style: "bg-danger-soft text-on-danger-soft" },
    ...(messages.length > 1 ? [
      { label: t.contacted, time: messages[0].createdAt, icon: MessageCircle, style: "bg-surface-low text-primary" },
    ] : []),
    { label: t[outcome], time: last?.createdAt, icon: Check, style: "bg-primary text-on-primary" },
  ];

  return (
    <>
      <div className="relative flex-1 space-y-4 overflow-y-auto px-4 py-6">
        <section role="status" className="card flex flex-col items-center gap-3 p-6 text-center">
          <div className="grid size-16 place-items-center rounded-full bg-primary-soft text-primary">
            <Icon size={32} strokeWidth={2.3} />
          </div>
          <div>
            <h2 className="text-lg leading-6 font-semibold tracking-[-.2px]">{t[outcome]}</h2>
            {last && <p className="mt-1 text-[13px] leading-[18px] text-pretty text-ink-muted">{displayText(last.text, conversation.awb)}</p>}
          </div>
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
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold">{t.timeline}</h3>
            {amount && outcome !== "prepaid" &&
              <span className="shrink-0 rounded-full bg-primary-soft px-2 py-1 text-xs font-medium text-on-primary-soft tabular-nums">COD {amount}</span>}
          </div>
          <ol>
            {steps.map(({ label, time, icon: Step, style }, i) => (
              <li key={label} className="group flex gap-3">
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
