import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import {
  AudioLines, Languages, MessageSquare, Mic, MicOff, Phone, PhoneOff, SendHorizontal,
  Volume2, VolumeX,
} from "lucide-react";
import type { Lang } from "@/lib/agent/types";
import { BrandMark, BrandTitle } from "../chat/Brand";
import { labels, languages, locales } from "../chat/labels";
import { amountFor, displayText, maskedId, type Chat } from "../chat/model";
import type { SendMessage } from "../chat/useChat";
import type { Session } from "./usePhone";
import { useVoice } from "./useVoice";
import { voiceLabels } from "./labels";

type Props = {
  session: Session;
  chat: Chat;
  lang: Lang;
  connect: () => void;
  close: (action?: "end" | "decline") => void;
  send: SendMessage;
};

function Timer() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const interval = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(interval);
  }, []);
  const pad = (value: number) => String(value).padStart(2, "0");
  return <span className="tabular-nums">{pad(Math.floor(elapsed / 60))}:{pad(elapsed % 60)}</span>;
}

function CallHeader({ chat, lang, status, rings, motion }: {
  chat: Chat; lang: Lang; status?: string; rings?: Ref<HTMLDivElement>; motion?: "ringing" | "speaking" | "listening";
}) {
  const amount = amountFor(chat);
  return (
    <>
      <header className="flex shrink-0 items-center justify-between gap-2 text-xs font-medium">
        <div className="flex items-center gap-1 rounded-full border border-white/20 bg-white/5 px-3 py-1">
          <Languages size={16} className="shrink-0 text-accent" /> {languages[lang]}
        </div>
        <span className="rounded-full bg-primary px-3 py-1 tabular-nums">
          #{maskedId(chat.conversation.awb)} · COD {amount}
        </span>
      </header>
      <section className={`flex shrink-0 items-center justify-center gap-3 text-center ${status ? "flex-col py-2" : ""}`}>
        <div ref={rings} data-voice={motion} className={`relative grid place-items-center ${status ? "size-[clamp(112px,16dvh,144px)]" : "size-18"}`}>
          <div className="call-ring absolute inset-1 rounded-full border-2 border-accent/50" />
          <div className="call-ring absolute inset-2 rounded-full border-2 border-primary/60" />
          <div className="relative grid size-[66%] place-items-center rounded-full border-4 border-white/10 bg-primary text-on-primary shadow-lg">
            <BrandMark size={status ? 44 : 28} />
          </div>
        </div>
        <div>
          <BrandTitle lang={lang} />
          <p className="mt-1 text-[15px] font-semibold text-primary-soft">
            {status ? <span role="status">{status}</span> : <Timer />}
          </p>
        </div>
      </section>
    </>
  );
}

const control = "flex flex-col items-center gap-1 rounded-xl text-xs font-medium text-primary-soft";
const circle = "grid size-14 place-items-center rounded-full border border-white/15 bg-white/10 text-surface-low";
const endButton = "grid size-16 place-items-center rounded-full bg-danger text-white";
const wide = "flex w-full items-center justify-center gap-2 rounded-full px-3 py-2 font-semibold";

function LiveCall({ chat, session, close, send }: Omit<Props, "session" | "lang" | "connect"> &
  { session: Extract<Session, { mode: "live" }> }) {
  const rings = useRef<HTMLDivElement>(null);
  const onLevel = useCallback((level: number) => {
    rings.current?.style.setProperty("--mic-level", String(level));
  }, []);
  const call = useVoice(session, chat.conversation, send, close, onLevel);
  const { lang, step, captions, muted, speaker, partial, notice } = call;
  const t = voiceLabels[lang];
  const [draft, setDraft] = useState("");
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [captions, partial, step]);
  const status = step === "failed" ? labels[lang].unsent :
    step === "thinking" ? labels[lang].sending :
    step === "listening" && muted ? t.muted : partial === "…" ? t.thinking : t[step];
  const motion = step === "speaking" && speaker ? "speaking" :
    step === "listening" && !muted && partial !== "…" ? "listening" : undefined;

  return (
    <>
      <CallHeader chat={chat} lang={lang} rings={rings} motion={motion} />
      <section lang={locales[lang]} tabIndex={0} aria-label={t.captions}
        className="flex min-h-48 flex-col gap-3 overflow-y-auto rounded-[18px] border border-white/20 bg-ink p-4">
        <div className="flex items-center justify-between gap-2 text-xs font-medium">
          <h2 className="tracking-wider text-accent uppercase">{t.captions}</h2>
          <span role="status" className="flex items-center gap-1 text-primary-soft">
            <AudioLines size={16} className="shrink-0" />{status}
          </span>
        </div>
        {call.audioError && <p role="alert" className="text-xs text-accent-soft">{t.audioError}</p>}
        <div ref={log} role="log" tabIndex={0} aria-live="polite" aria-label={t.captions} className="min-h-24 max-h-[30dvh] space-y-3 overflow-y-auto">
          {captions.map(({ mine, text }, i) =>
            <div key={i} className={`rounded-xl p-3 ${mine ? "border border-white/20 text-[13px]" : "bg-white/5"}`}>
              <p className="mb-1 text-xs font-medium text-primary-soft">{mine ? labels[lang].you : "Dellivery Assist"}</p>
              <p dir="auto">{displayText(text, chat.conversation.awb)}</p>
            </div>)}
          {partial && <p>{displayText(partial, chat.conversation.awb)}</p>}
        </div>
        {notice && <p role="status" className="text-[13px] text-accent-soft">{t[notice]}</p>}
        {step === "text" && <form className="flex gap-2" onSubmit={event => {
          event.preventDefault();
          void call.submit(draft);
          setDraft("");
        }}>
          <input value={draft} onChange={event => setDraft(event.target.value)} aria-label={t.text}
            placeholder={t.text} className="min-w-0 flex-1 rounded-full bg-surface px-4 text-base text-ink placeholder:text-ink-muted" />
          <button type="submit" aria-label={labels[lang].send} disabled={!draft.trim()}
            className="grid size-11 place-items-center rounded-full bg-primary text-white"><SendHorizontal size={18} /></button>
        </form>}
      </section>
      <footer className="flex shrink-0 flex-col gap-4 pt-2">
        <div className="grid grid-cols-3 items-center justify-items-center gap-3">
          <button type="button" className={control} aria-pressed={muted} onClick={step === "text" ? call.retryMic : call.toggleMute}>
            <span className={circle}>{muted || step === "text" ? <MicOff /> : <Mic />}</span>
            {step === "text" ? labels[lang].retry : muted ? t.unmute : t.mute}
          </button>
          <button type="button" className={control} onClick={() => close()}>
            <span className={endButton}><PhoneOff /></span>{t.end}
          </button>
          <button type="button" className={control} aria-pressed={speaker} onClick={call.toggleSpeaker}>
            <span className={speaker ? "grid size-14 place-items-center rounded-full bg-primary-soft text-on-primary-soft" : circle}>
              {speaker ? <Volume2 /> : <VolumeX />}
            </span>{t.speaker}
          </button>
        </div>
        <button type="button" onClick={() => close()} className={wide + " bg-accent text-on-accent"}>
          <MessageSquare size={17} />{t.chat}
        </button>
      </footer>
    </>
  );
}

export function CallScreen({ chat, lang, session, connect, close, send }: Props) {
  const t = voiceLabels[lang];
  const { mode } = session;
  const ringing = mode === "ringing";
  const status = ringing ? t.incoming : mode === "error" ? t.failed : mode === "ready" ? t.start : t.connecting;
  const screen = useRef<HTMLDivElement>(null);
  useEffect(() => { screen.current?.focus(); }, []);
  return (
    <div ref={screen} role="region" tabIndex={0} aria-label={labels[lang].call} lang={locales[lang]}
      className="dock relative flex h-full flex-col justify-between gap-3 overflow-y-auto bg-call-dark px-4 pt-4 text-surface-low">
      {session.mode === "live" ? (
        <LiveCall chat={chat} session={session} close={close} send={send} />
      ) : (
        <>
          <CallHeader chat={chat} lang={lang} status={status} motion={ringing ? "ringing" : undefined} />
          <footer className="space-y-3 pb-3">
            {mode !== "connecting" && <button className={wide + " bg-primary text-on-primary"} onClick={connect}>
              <Phone size={18} />{ringing ? t.accept : mode === "error" ? labels[lang].retry : t.start}
            </button>}
            <button className={wide + " bg-danger text-white"} onClick={() => close(ringing ? "decline" : "end")}>
              <PhoneOff size={18} />{ringing ? t.decline : t.chat}
            </button>
          </footer>
        </>
      )}
    </div>
  );
}
