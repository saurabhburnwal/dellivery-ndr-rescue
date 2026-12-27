"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight, ArrowUpRight, Bot, Check, CircleCheck, Download, ExternalLink, Plus, QrCode, Smartphone,
} from "lucide-react";
import { Suspense, useState } from "react";
import { openingText } from "@/lib/agent/templates";
import type { Lang, ReasonCode } from "@/lib/agent/types";
import { send, useAction, useResource } from "@/components/ops/api";
import { CallActions } from "@/components/ops/CallActions";
import { ChatCode } from "@/components/ops/ChatCode";
import {
  type ConversationDetail, conversationUrl, languageCodes, languageTag, languageLabel, languages, nativeNames, reasons,
} from "@/components/ops/data";
import { DeliveryScene } from "@/components/ops/DeliveryScene";
import { issueCodes, IssueIcon } from "@/components/ops/Issue";
import { Thread } from "@/components/ops/Thread";
import { useMetrics } from "@/components/ops/Metrics";
import { Feedback, Notice, primary, secondary, Status } from "@/components/ops/ui";

type Session = { conversationId: string; chatUrl: string };

function Ingest() {
  const action = useAction();
  const { refresh } = useMetrics();
  function load() {
    action.run("ingest", async () => {
      const { started } = await send<{ started: number }>("/api/ops/ingest");
      void refresh();
      return started ? `Started ${started} new conversation${started === 1 ? "" : "s"}.` : "No new open deliveries found.";
    });
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 text-[13px]">
      <button className="flex items-center gap-2 py-2 font-medium text-ink-muted hover:text-primary" onClick={load} disabled={!!action.pending}>
        <Download size={16} aria-hidden /> {action.pending ? "Loading deliveries…" : "Load open failed deliveries"}
      </button>
      <Feedback error={action.error} success={action.success} />
      {action.success && <Link className="font-medium text-primary hover:underline" href="/console">View conversations</Link>}
    </div>
  );
}

function Preview({ reason, language }: { reason: ReasonCode; language: Lang }) {
  const opening = openingText({
    reasonCode: reason, brand: "Demo", awb: "DLV12345", ndrId: "", city: "Pune",
    preferredLanguage: language, codAmount: 499, attemptNo: 1,
  }, language);
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-3xl bg-linear-to-b from-[#e5e6ff] to-[#eeefff] dark:from-[#232552] dark:to-[#171a3a]">
      <div className="flex flex-1 flex-col justify-center gap-3 p-4 pb-0 sm:gap-5 sm:px-9 sm:pt-8">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold"><Smartphone size={18} aria-hidden />Customer preview</h2>
          <span className="rounded-full bg-card/70 px-3 py-1 text-xs font-medium text-on-primary-soft">Sample</span>
        </div>
        <div className="rounded-2xl rounded-bl-sm bg-card p-4 sm:p-5 shadow-[0_8px_30px_#3b3b9720]">
          <div className="mb-2 flex items-center gap-2 font-semibold text-primary"><Bot size={19} aria-hidden /> AI agent</div>
          <p aria-live="polite" lang={languageTag(language)} className="text-[15px] leading-relaxed">{opening}</p>
        </div>
      </div>
      <DeliveryScene />
    </section>
  );
}

function Ready({ session, reset }: { session: Session; reset: () => void }) {
  const { data, error, refresh } = useResource<ConversationDetail>(conversationUrl(session.conversationId), 3000);
  const conversation = data?.conversation;
  return (
    <>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 role="status" className="desk-title flex items-center gap-3"><CircleCheck className="text-success" aria-hidden />Test delivery ready</h1>
        <button onClick={reset} className={secondary}><Plus size={16} aria-hidden />New demo</button>
      </header>
      <div className="grid gap-5 lg:grid-cols-[.85fr_1.15fr]">
        <section className="desk-panel flex flex-col items-center gap-4 p-5 text-center sm:p-7">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><QrCode size={20} aria-hidden />Reply as the customer</h2>
          <p className="text-ink-muted">Scan the code or open the chat on this device.</p>
          <ChatCode url={session.chatUrl} />
          <a className={primary + " min-h-11 w-full text-sm!"} href={session.chatUrl} target="_blank" rel="noopener noreferrer">
            Open chat <ExternalLink size={16} aria-hidden />
          </a>
          <p className="max-w-full font-mono text-xs text-ink-muted select-all">{session.chatUrl}</p>
          <details className="w-full border-t border-line pt-4 text-left">
            <summary className="cursor-pointer py-1 font-semibold">Test calls &amp; reminders</summary>
            <div className="pt-3">
              <CallActions demo refresh={refresh} id={session.conversationId} reminded={!!conversation?.reminderSentAt}
                disabled={conversation?.status === "opted_out" || conversation?.optedOut} />
            </div>
          </details>
        </section>
        <section className="desk-panel flex h-[min(65dvh,38rem)] min-h-96 min-w-0 flex-col overflow-hidden lg:h-auto lg:max-h-[42rem]">
          <header className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-4">
            <h2 className="text-lg font-semibold">Live preview</h2>
            {conversation && <Status value={conversation.status} />}
            {conversation && <p className="w-full text-[13px] text-ink-muted">{conversation.awb} · {reasons[conversation.reasonCode]} · {languageLabel(conversation.lang)}</p>}
          </header>
          <Feedback error={error} retry={refresh} />
          {data ? <Thread messages={data.messages} phone={data.conversation.ndr.customer.phone} /> : !error && <Notice>Loading preview…</Notice>}
          <Link href={`/console?id=${encodeURIComponent(session.conversationId)}`} className="mt-auto flex items-center justify-center gap-1 border-t border-line p-4 font-semibold text-primary hover:bg-surface-low">
            View conversation <ArrowUpRight size={16} aria-hidden />
          </Link>
        </section>
      </div>
    </>
  );
}

const choice = "relative flex cursor-pointer items-center rounded-xl border border-line bg-card hover:bg-surface has-checked:border-primary has-checked:bg-surface-low has-checked:text-on-primary-soft has-focus-visible:outline-2 has-focus-visible:outline-primary";
function Demo() {
  const params = useSearchParams();
  const [reason, setReason] = useState<ReasonCode>(() => issueCodes.find(r => r === params.get("reason")) ?? "ADDRESS_ISSUE");
  const [language, setLanguage] = useState<Lang>(() => languageCodes.find(l => l === params.get("language")) ?? "hi");
  const [session, setSession] = useState<Session>();
  const metrics = useMetrics();
  const action = useAction();

  function create() {
    action.run("create", async () => {
      const next = await send<Session>("/api/ops/demo-ndr", { reason_code: reason, language });
      setSession(next);
      void metrics.refresh();
    });
  }
  if (session) return <Ready session={session} reset={() => setSession(undefined)} />;
  return (
    <>
      <header className="mb-4 sm:mb-6">
        <h1 className="desk-title">Try a delivery rescue</h1>
        <p className="mt-1 text-sm text-ink-muted sm:mt-2 sm:text-[15px]">Create a test delivery, then reply as the customer.</p>
      </header>
      <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr] lg:gap-7">
        <form className="desk-panel flex flex-col gap-4 p-4 sm:gap-6 sm:p-7" onSubmit={e => { e.preventDefault(); create(); }}>
          <fieldset disabled={!!action.pending}>
            <legend className="mb-3 text-base font-semibold">What went wrong?</legend>
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              {issueCodes.map(code => (
                <label key={code} className={choice + " min-h-12 gap-1.5 p-1.5 text-[13px] font-medium last:col-span-2 sm:gap-2.5 sm:p-2.5 sm:text-sm"}>
                  <input type="radio" className="sr-only" name="reason_code" value={code} checked={reason === code} onChange={() => setReason(code)} />
                  <IssueIcon code={code} small />{reasons[code]}
                  {reason === code && <Check className="ml-auto hidden text-primary sm:block" size={17} aria-hidden />}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset disabled={!!action.pending}>
            <legend className="mb-3 text-base font-semibold">Customer language</legend>
            <div className="grid grid-cols-6 gap-2 sm:grid-cols-5">
              {languageCodes.map(code => (
                <label key={code} className={choice + " col-span-2 min-h-11 flex-col justify-center gap-0.5 px-1 py-1.5 text-[13px] font-medium has-checked:ring-1 has-checked:ring-primary sm:col-span-1 sm:min-h-16 sm:text-sm max-sm:nth-[-n+2]:col-span-3"}>
                  <input type="radio" className="sr-only" name="language" value={code} checked={language === code} onChange={() => setLanguage(code)} />
                  {languages[code]}
                  {nativeNames[code] !== languages[code] && <span lang={code} className="text-[13px] font-normal">{nativeNames[code]}</span>}
                </label>
              ))}
            </div>
          </fieldset>
          <Feedback error={action.error} />
          <button type="submit" disabled={!!action.pending} className={primary + " mt-auto min-h-12 text-[15px]!"}>
            {action.pending ? "Creating…" : "Create test delivery"} <ArrowRight size={18} aria-hidden />
          </button>
        </form>
        <Preview reason={reason} language={language} />
      </div>
      <Ingest />
    </>
  );
}

export default function DemoPage() {
  return (
    <div className="mx-auto max-w-[1220px] p-4 sm:p-8 xl:py-10">
      <Suspense fallback={<Notice>Loading demo…</Notice>}><Demo /></Suspense>
    </div>
  );
}
