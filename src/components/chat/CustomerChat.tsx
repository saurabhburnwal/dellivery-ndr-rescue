"use client";

import { useState } from "react";
import { LoaderCircle, PackageSearch, WifiOff, X } from "lucide-react";
import type { Lang } from "@/lib/agent/types";
import { CallScreen } from "../call/CallScreen";
import { usePhone } from "../call/usePhone";
import { voiceLabels } from "../call/labels";
import { ChatHeader, ParcelPattern } from "./Brand";
import { labels, locales } from "./labels";
import { amountFor, finalState } from "./model";
import { Summary } from "./Summary";
import { Thread } from "./Thread";
import { useChat } from "./useChat";

function ChatStatus({ problem, retry }: { problem?: "missing" | "offline"; retry: () => void }) {
  const missing = problem === "missing";
  const Icon = missing ? PackageSearch : problem ? WifiOff : LoaderCircle;
  return (
    <div role="status" className="relative m-auto flex max-w-sm flex-col items-center gap-3 p-6 text-center">
      <div className="grid size-16 place-items-center rounded-full bg-primary-soft text-primary">
        <Icon size={30} className={problem ? "" : "motion-safe:animate-spin"} />
      </div>
      <h1 className="text-lg font-semibold">
        {missing ? "We couldn’t find this parcel" : problem ? "Chat is unavailable" : "Opening Dellivery Assist…"}
      </h1>
      {problem && <p className="text-ink-muted">
        {missing ? "Please open the full link in your latest delivery message." : "Check your connection and try again."}
      </p>}
      {problem === "offline" &&
        <button type="button" onClick={retry} className="rounded-full bg-primary px-6 font-semibold text-on-primary">Retry</button>}
    </div>
  );
}

export function CustomerChat({ token, openCall = false }: { token: string; openCall?: boolean }) {
  const { chat, url, outgoing, send, sending, problem, refresh, editFailed } = useChat(token);
  const [selection, select] = useState<Lang>();
  const [viewed, setViewed] = useState<string>();
  const lang = selection ?? chat?.conversation.lang ?? "en";
  const phone = usePhone(url, chat, lang, openCall);
  if (!chat || problem === "missing") {
    return <><ParcelPattern /><ChatStatus problem={problem} retry={refresh} /></>;
  }

  const { conversation } = chat;
  const outcome = finalState(conversation);
  const showSummary = outcome && viewed !== outcome;
  const back = () => setViewed(outcome ?? undefined);
  const canCall = !outcome && !conversation.humanTakeover && conversation.status !== "handed_off" && !sending && !outgoing;
  const t = labels[lang];

  return (
    <>
      <div lang={locales[lang]} className={phone.session ? "hidden" : "relative flex h-full flex-col"}>
        <ParcelPattern />
        <ChatHeader lang={lang} changeLanguage={select} awb={conversation.awb} amount={amountFor(chat)}
          call={canCall ? phone.connect : undefined} back={showSummary ? back : undefined} />
        {(problem || phone.error) && (
          <div role="alert" className="relative flex items-center justify-between gap-2 bg-warning-soft px-4 text-[13px] text-on-warning-soft">
            {phone.error ? voiceLabels[lang].callError : t.offline}
            {phone.error
              ? <button type="button" className="grid place-items-center" onClick={phone.clearError} aria-label={t.back}><X size={18} /></button>
              : <button type="button" className="rounded-lg font-semibold underline" onClick={refresh}>{t.retry}</button>}
          </div>
        )}
        {showSummary
          ? <Summary chat={chat} lang={lang} outcome={outcome} back={back} />
          : <Thread chat={chat} lang={lang} send={send} sending={sending} outgoing={outgoing} editFailed={editFailed}
              visible={!phone.session}
              summary={outcome ? () => setViewed(undefined) : undefined} />}
      </div>
      {phone.session && <CallScreen session={phone.session} chat={chat} lang={lang} connect={phone.connect}
        close={phone.close} send={send} />}
    </>
  );
}
