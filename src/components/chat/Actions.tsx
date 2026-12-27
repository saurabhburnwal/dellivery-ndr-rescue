import { useState } from "react";
import { Banknote, CalendarDays, Check, CircleCheck, MapPin, Send as SendIcon, Smartphone } from "lucide-react";
import { formatIstDate, getAllowedReattemptDates } from "@/lib/agent/policy";
import { slotLabel } from "@/lib/agent/templates";
import type { Lang, Slot } from "@/lib/agent/types";
import { labels } from "./labels";
import { addressText, amountFor, currentPendingId, dayLabel, maskedId, readbackText, slots, slotText, type Chat, type Send } from "./model";

type ActionProps = { lang: Lang; send: Send };
const card = "card bubble flex w-[95%] flex-col gap-3 p-4 !rounded-tl-sm";
const button = "inline-flex items-center justify-center gap-2 rounded-full px-3 py-2 font-semibold";
const option = "flex items-center justify-between rounded-xl border border-line px-3 py-2 font-semibold hover:border-primary aria-pressed:border-primary aria-pressed:bg-surface-low aria-pressed:text-on-primary-soft";

export function SlotPicker({ lang, send, chat }: ActionProps & { chat: Chat }) {
  const t = labels[lang];
  const amount = amountFor(chat);
  const days = getAllowedReattemptDates(new Date());
  const { pending, slotDraft } = chat.conversation;
  const draft = slotDraft ?? (pending?.type === "reattempt" ? pending : null);
  const [selected, select] = useState(draft?.date ?? days[0]);
  const date = days.includes(selected) ? selected : days[0];
  const [slot, setSlot] = useState<Slot>(draft?.slot ?? "morning");
  return (
    <section className={card} aria-label={t.choose}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] leading-5 font-semibold">{t.reschedule}</h2>
          <p className="mt-0.5 text-[13px] text-ink-muted tabular-nums">#{maskedId(chat.conversation.awb)} · {amount}</p>
        </div>
        <span className="shrink-0 rounded-full bg-accent-soft px-2 py-1 text-xs font-medium text-on-accent-soft">COD</span>
      </div>
      <div className="flex gap-1" role="group" aria-label={t.date}>
        {days.map(day => (
          <button type="button" key={day} aria-pressed={date === day} onClick={() => select(day)}
            title={dayLabel(day, lang, true)}
            className="flex-1 rounded-xl bg-surface-low px-1 text-xs font-semibold hover:bg-primary-soft aria-pressed:bg-primary aria-pressed:text-on-primary">
            {dayLabel(day, lang)}
          </button>
        ))}
      </div>
      <div className="grid gap-2" role="group" aria-label={t.slot}>
        {slots.map(value => (
          <button type="button" key={value} aria-pressed={slot === value} className={option} onClick={() => setSlot(value)}>
            <span className="first-letter:uppercase">{slotLabel(lang, value)}</span>
            <span className={`size-4 rounded-full border-2 ${slot === value ? "border-primary bg-primary ring-2 ring-white ring-inset" : "border-ink-muted"}`} />
          </button>
        ))}
      </div>
      <button type="button" onClick={() => send(slotText(date, slot, lang))} className={button + " bg-primary text-on-primary"}>
        <CalendarDays size={18} /> {t.sendSlot}
      </button>
    </section>
  );
}

export function SlotChips({ lang, send }: ActionProps) {
  const today = formatIstDate(new Date());
  const day = getAllowedReattemptDates(new Date()).find(d => d > today)!;
  return (
    <div className="flex gap-2">
      {(["morning", "evening"] as const).map(slot => (
        <button type="button" key={slot} onClick={() => send(slotText(day, slot, lang))}
          className="group flex-1 rounded-xl text-xs font-medium text-ink">
          <span className="block rounded-full border border-line bg-surface-low px-2 py-1 group-hover:bg-primary-soft group-first:border-accent group-first:bg-accent-soft group-first:text-on-accent-soft">
            {dayLabel(day, lang)} · {slotLabel(lang, slot)}
          </span>
        </button>
      ))}
    </div>
  );
}

export function AddressForm({ lang, send, city }: ActionProps & { city: string }) {
  const t = labels[lang];
  return (
    <form className={card} onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const field = (key: string) => String(data.get(key)).trim();
      send(addressText(field("house"), field("landmark"), field("pin"), lang));
    }}>
      <h2 className="flex items-center gap-2 text-[15px] font-semibold">
        <MapPin size={20} className="shrink-0 text-primary" />{t.address} · {city}
      </h2>
      {(["house", "landmark", "pin"] as const).map(name => (
        <label key={name} className="text-xs font-medium text-ink-muted">
          {t[name]}
          <input required name={name} inputMode={name === "pin" ? "numeric" : "text"}
            autoComplete={name === "pin" ? "postal-code" : name === "house" ? "address-line1" : "off"}
            maxLength={name === "pin" ? 6 : undefined} pattern={name === "pin" ? "[0-9]{6}" : ".*\\S.*"}
            title={t[name]} className="mt-1 block min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base font-normal text-ink" />
        </label>
      ))}
      <button className={button + " bg-primary text-on-primary"}><SendIcon size={17} />{t.sendAddress}</button>
    </form>
  );
}

export function ConfirmCard({ lang, send, chat, confirming = false }: ActionProps & { chat: Chat; confirming?: boolean }) {
  const t = labels[lang];
  const pendingId = currentPendingId(chat);
  const address = chat.conversation.pending?.type === "address";
  const Icon = address ? MapPin : CircleCheck;
  return (
    <section className={card}>
      <h2 className="flex items-center gap-2 text-[15px] font-semibold">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-on-primary-soft">
          <Icon size={20} />
        </span>
        {address ? t.address : t.review}
      </h2>
      <p className="rounded-xl border border-line bg-surface-low p-3 font-medium whitespace-pre-wrap">{readbackText(chat, lang)}</p>
      <button type="button" disabled={!pendingId || confirming} aria-busy={confirming}
        onClick={() => pendingId && !confirming && send(t.yes, { pendingId })}
        className={button + (confirming ? " bg-primary-soft text-on-primary-soft" : " bg-accent text-on-accent disabled:opacity-50")}>
        <Check size={18} className="confirm-check shrink-0" />{confirming ? t.sending : t.confirm}
      </button>
      <button type="button" disabled={confirming} onClick={() => send(t.no)}
        className={button + " border border-line text-primary enabled:hover:bg-surface-low disabled:opacity-50"}>
        {t.change}
      </button>
    </section>
  );
}

export function CashOptions({ lang, send }: ActionProps) {
  const t = labels[lang];
  return (
    <div className={card}>
      <button type="button" onClick={() => send(t.onlineText)} className={button + " bg-accent text-on-accent"}>
        <Smartphone size={18} className="shrink-0" />{t.pay}
      </button>
      <button type="button" onClick={() => send(t.cashText)} className={button + " bg-primary text-on-primary"}>
        <Banknote size={18} className="shrink-0" />{t.cash}
      </button>
    </div>
  );
}
