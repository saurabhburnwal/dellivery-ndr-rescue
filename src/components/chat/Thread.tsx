import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CheckCheck, CircleAlert, Clock3, RotateCcw, SendHorizontal } from "lucide-react";
import type { Lang } from "@/lib/agent/types";
import { formatIstDate } from "@/lib/agent/policy";
import { AddressForm, CashOptions, ConfirmCard, SlotChips, SlotPicker } from "./Actions";
import { labels, type Labels } from "./labels";
import { clockTime, dayLabel, displayText, nextAction, type Chat, type Message } from "./model";
import { messageKey, type Outgoing } from "./merge";
import type { SendMessage } from "./useChat";

type Props = {
  chat: Chat;
  lang: Lang;
  send: SendMessage;
  sending: boolean;
  visible: boolean;
  editFailed: () => void;
  outgoing?: Outgoing;
  summary?: () => void;
};

function Bubble({ id, role, text, createdAt, t, state }: Pick<Message, "role" | "text" | "createdAt"> &
  { id: string | number; t: Labels; state?: Outgoing["state"] }) {
  const mine = role === "customer";
  const speaker = mine ? t.you : role === "ops" ? t.support : "Dellivery Assist";
  return (
    <div data-message={id} data-side={mine ? "customer" : "agent"}
      onAnimationEnd={event => event.currentTarget.classList.remove("arriving")}
      className={`bubble flex w-fit max-w-[88%] flex-col gap-1 rounded-[18px] px-4 py-3 shadow-xs ${mine
      ? "self-end rounded-tr-sm bg-primary text-on-primary"
      : "rounded-tl-sm border border-line bg-card"}`}>
      <span className={role === "ops" ? "text-xs font-semibold text-primary" : "sr-only"}>{speaker}</span>
      <p dir="auto" className="whitespace-pre-wrap">{text}</p>
      <div className={`flex items-center justify-end gap-1 text-xs font-medium tabular-nums ${mine ? "text-primary-soft" : "text-ink-muted"}`}>
        <time dateTime={createdAt}>{clockTime(createdAt)}</time>
        {mine && (state === "sending" ? <><Clock3 size={14} aria-hidden />{t.sending}</> :
          state === "failed" ? <CircleAlert size={14} aria-label={t.unsent} /> : <CheckCheck size={15} aria-label={t.sent} />)}
      </div>
    </div>
  );
}

function Typing({ t }: { t: Labels }) {
  return (
    <div className="card flex w-fit gap-1 rounded-tl-sm px-4 py-4">
      <span className="sr-only">{t.typing}</span>
      {[0, 1, 2].map(n => <span key={n} className="size-2 rounded-full bg-primary motion-safe:animate-bounce"
        style={{ animationDelay: n * 120 + "ms" }} />)}
    </div>
  );
}

export function Thread({ chat, lang, send, outgoing, sending, summary, visible, editFailed }: Props) {
  const { messages, conversation: c } = chat;
  const t = labels[lang];
  const [draft, setDraft] = useState("");
  const viewport = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const firstId = messages[0]?.id;
  const lastId = messages.at(-1)?.id;
  const confirming = !!outgoing?.pendingId && outgoing.pendingId === c.pending?.id && outgoing.state !== "failed";
  const action = (sending || outgoing) && !confirming ? null : nextAction(chat);
  const chooseSlot = action === "collect_slot";
  const optedOut = c.status === "opted_out";
  const days = messages.map(m => formatIstDate(new Date(m.createdAt)));
  const feedback = (
    <>
      {outgoing && <Bubble id={outgoing.clientId} role="customer" text={displayText(outgoing.text, c.awb)} t={t}
        createdAt={outgoing.createdAt} state={outgoing.state} />}
      {sending && !c.humanTakeover && <Typing t={t} />}
    </>
  );

  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box) return;
    // This parent survives the switch from an open thread to its summary.
    if (!summary && box.parentElement) box.parentElement.dataset.openChat = c.id;
    const previous = seen.current;
    const ids = new Set<string>();
    for (const bubble of box.querySelectorAll<HTMLElement>("[data-message]")) {
      const id = bubble.dataset.message!;
      if (visible && previous && !previous.has(id)) bubble.classList.add("arriving");
      ids.add(id);
    }
    seen.current = ids;
  }, [messages, outgoing, visible, c.id, summary]);

  useEffect(() => {
    const box = viewport.current;
    if (visible && box && !confirming && (lastId !== firstId || sending || outgoing)) {
      box.scrollTop = box.scrollHeight;
    }
  }, [lastId, firstId, sending, outgoing, action, visible, confirming]);

  return (
    <>
      <div ref={viewport} role="log" tabIndex={0} aria-live="polite" aria-label={t.chat} aria-relevant="additions"
        className="relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 *:shrink-0">
        <div className="flex flex-col items-center gap-2 text-center text-xs font-medium">
          {days[0] && <span className="rounded-full border border-line bg-card px-3 py-1 text-ink-muted">{dayLabel(days[0], lang)}</span>}
          <p className="flex items-center gap-1 rounded-full bg-danger-soft px-3 py-1 text-on-danger-soft">
            <CircleAlert className="shrink-0" size={14} /> {t.failed} · <time dateTime={c.attemptedAt} className="shrink-0">{clockTime(c.attemptedAt)}</time>
          </p>
        </div>
        {!messages.length && !outgoing && <p className="self-center text-center text-ink-muted">{t.empty}</p>}
        {messages.map((m, i) => (
          <Fragment key={messageKey(m)}>
            {i > 0 && days[i] !== days[i - 1] &&
              <span className="self-center rounded-full border border-line bg-card px-3 py-1 text-xs text-ink-muted">{dayLabel(days[i], lang)}</span>}
            <Bubble id={messageKey(m)} role={m.role} text={displayText(m.text, c.awb)} createdAt={m.createdAt} t={t} />
          </Fragment>
        ))}
        {action === "confirm" && <ConfirmCard key={c.pending?.id} lang={lang} chat={chat} send={send} confirming={confirming} />}
        {/* Keep live announcements without shifting the button under the customer's finger. */}
        {confirming ? <div className="sr-only">{feedback}</div> : feedback}
        {outgoing?.state === "failed" && (
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => {
              if (!outgoing.pendingId) setDraft(draft || outgoing.text);
              editFailed();
              input.current?.focus();
            }} className="rounded-full bg-card px-4 font-semibold text-primary">{t.change}</button>
            <button type="button" onClick={() => void send(outgoing.text, outgoing)}
              className="inline-flex items-center gap-2 rounded-full bg-danger-soft px-4 font-semibold text-on-danger-soft">
              <RotateCcw size={16} className="shrink-0" />{t.unsent} · {t.retry}
            </button>
          </div>
        )}
        {chooseSlot && <SlotPicker key={`${c.slotDraft?.date}-${c.slotDraft?.slot}`} lang={lang} chat={chat} send={send} />}
        {action === "collect_address" && <AddressForm lang={lang} city={c.city} send={send} />}
        {action === "offer_prepaid" && <CashOptions lang={lang} send={send} />}
        {summary && <button className="rounded-full bg-primary-soft px-4 font-semibold text-on-primary-soft" onClick={summary}>{t.details}</button>}
      </div>
      <footer className="dock relative shrink-0 border-t border-line bg-card px-3">
        {chooseSlot && <SlotChips lang={lang} send={send} />}
        {summary && <p className="pt-3 text-center text-xs font-medium text-ink-muted">{optedOut ? t.opt_out : t.stop}</p>}
        {!optedOut && (
          <form className={`flex gap-2 ${chooseSlot ? "pt-0.5" : "pt-3"}`} onSubmit={event => {
            event.preventDefault();
            if (sending || outgoing || !draft.trim()) return;
            void send(draft);
            setDraft("");
            input.current?.focus();
          }}>
            <input ref={input} aria-label={t.placeholder} placeholder={t.placeholder} value={draft}
              onChange={e => setDraft(e.target.value)} enterKeyHint="send"
              className="min-h-11 min-w-0 flex-1 rounded-full border border-line bg-surface px-4 text-base placeholder:text-sm placeholder:text-ink-muted" />
            <button type="submit" disabled={!draft.trim() || sending || !!outgoing} aria-label={t.send}
              className="grid size-11 place-items-center rounded-full bg-primary text-on-primary enabled:hover:bg-on-primary-soft">
              <SendHorizontal size={20} />
            </button>
          </form>
        )}
      </footer>
    </>
  );
}
