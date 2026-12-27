"use client";

import { ArrowLeft, Ban, Bot, CirclePause, Hand, Headset, Languages, MapPin, Package, PanelRight, Send, TriangleAlert, Wallet } from "lucide-react";
import { useState } from "react";
import { canCloseChat } from "@/lib/db/lifecycle";
import { send, useAction, useResource } from "./api";
import { CallDialog } from "./CallActions";
import { ChatDialog } from "./ChatCode";
import { type ConversationDetail, conversationUrl, initials, languageLabel, maskPhone, reasons, type ShipmentHistory, time } from "./data";
import type { ReplyDraft } from "./drafts";
import { describeEvent, writeProblem } from "./events";
import { Thread } from "./Thread";
import { Timeline } from "./Timeline";
import { IssueIcon } from "./Issue";
import { Feedback, field, Notice, primary, secondary, Status } from "./ui";

function Shipment({ conversation, current }: {
  conversation: ConversationDetail["conversation"]; current?: ShipmentHistory["shipment"]["location"];
}) {
  const { awb, brand, ndr, lang, reasonCode } = conversation;
  // The TMS has the corrected address. The NDR keeps the one that failed.
  const { city, pincode } = current ?? ndr.address;
  return (
    <section className="grid gap-4 p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold"><Package size={19} className="text-primary" aria-hidden /> Shipment details</h2>
      <div className="flex items-center gap-3 rounded-xl bg-surface p-3">
        <IssueIcon code={reasonCode} />
        <div>
          <h3 className="font-semibold">{reasons[reasonCode]}</h3>
          <span className="font-mono text-xs text-ink-muted">{awb}</span>
        </div>
      </div>
      <dl className="grid gap-3 text-[13px]">
        {[
          { Icon: Package, title: "Brand", value: brand },
          { Icon: MapPin, title: "Location", value: city + " " + pincode },
          { Icon: Wallet, title: "COD", value: "₹" + ndr.cod_amount.toLocaleString("en-IN") },
          { Icon: Languages, title: "Language", value: languageLabel(lang) },
        ].map(({ Icon, title, value }) => (
          <div key={title} className="flex items-start justify-between gap-3">
            <dt className="flex items-center gap-2 text-ink-muted"><Icon size={15} aria-hidden />{title}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Reply({ id, enabled, refresh, draft }: {
  id: string; enabled: boolean; refresh: () => void; draft: ReplyDraft;
}) {
  const text = draft.text.trim();
  const action = useAction();
  const disabled = !enabled || !!action.pending;
  function submit() {
    if (disabled || !text) return;
    action.run("reply", async () => {
      try {
        const result = await send<{ messages: { text: string }[] }>(conversationUrl(id) + "/messages", { text });
        if (!result.messages.length) throw new Error("Reply was not sent. Check the customer’s status.");
        draft.change("");
      } finally {
        refresh();
      }
    });
  }
  return (
    <form className="grid gap-2 border-t border-line bg-card p-3 xl:p-4" onSubmit={e => { e.preventDefault(); submit(); }}>
      <Feedback error={action.error} />
      <div className="flex items-center gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Reply to customer</span>
          <input disabled={disabled} value={draft.text} onChange={e => draft.change(e.target.value)} className={field + " bg-surface!"}
            placeholder="Reply to customer…" />
        </label>
        <button disabled={disabled || !text} className={primary} type="submit">
          <Send size={16} aria-hidden />{action.pending ? "Sending…" : "Send reply"}
        </button>
      </div>
    </form>
  );
}

function Conversation({ data, refresh, stale, draft }: {
  data: ConversationDetail; refresh: () => Promise<void> | undefined; stale: boolean; draft: ReplyDraft;
}) {
  const { conversation, messages, timeline } = data;
  const { id, humanTakeover: taken, status, outcome } = conversation;
  const [history, setHistory] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const { name, phone } = conversation.ndr.customer;
  const action = useAction();
  const optedOut = status === "opted_out" || conversation.optedOut;
  const disabled = !!action.pending || stale || optedOut;
  const newestFirst = timeline.filter(e => e.conversationId === id).reverse();
  const since = newestFirst.find(e => e.type === "takeover_on");
  // Chat polls replace the timeline array. Only a changed result should read the TMS again.
  const lastWrite = newestFirst.find(e => e.type === "tms_write_ok" || writeProblem(e.type));
  const failure = lastWrite && writeProblem(lastWrite.type) ? lastWrite : undefined;
  const revision = [status, outcome, lastWrite?.id].join("/");
  const shipment = useResource<ShipmentHistory>(conversationUrl(id) + "/shipment", 0, revision);
  const eventCount = timeline.length + (shipment.data?.timeline.length ?? 0);
  function toggle() {
    action.run("takeover", async () => {
      await send(conversationUrl(id) + "/takeover", { on: !taken });
      await refresh();
    });
  }

  function close() {
    action.run("close", async () => {
      await send(conversationUrl(id) + "/close");
      await refresh();
    });
  }

  return (
    <div className="flex min-h-0 flex-1 max-[1180px]:flex-col">
      <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-line bg-card p-3 sm:px-5 sm:py-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-on-primary-soft max-[400px]:hidden" aria-hidden>{initials(name)}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="truncate text-base font-semibold tracking-tight">{name}</h2>
              <Status value={status} />
            </div>
            <p className="mt-0.5 truncate text-[13px] text-ink-muted">{maskPhone(phone)} · {conversation.awb}</p>
          </div>
          <div className="flex items-center gap-1.5">
            <ChatDialog token={conversation.token} />
            <CallDialog id={id} refresh={refresh} disabled={optedOut || stale} />
            <button aria-label="Shipment details and timeline" title="Shipment details and timeline" aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)} className={secondary + " hidden! size-10 p-0! aria-expanded:bg-surface-low aria-expanded:text-primary min-[1180px]:inline-flex!"}>
              <PanelRight size={18} aria-hidden />
            </button>
          </div>
        </header>
        <div className="flex border-b border-line bg-card text-[13px] font-medium min-[1180px]:hidden">
          <button aria-pressed={!history} onClick={() => setHistory(false)}
            className="flex-1 p-2 aria-pressed:bg-surface-low aria-pressed:text-primary">Chat</button>
          <button aria-pressed={history} onClick={() => setHistory(true)}
            className="flex-1 p-2 aria-pressed:bg-surface-low aria-pressed:text-primary">Shipment &amp; timeline ({eventCount})</button>
        </div>
        <Feedback error={action.error} />
        {failure && (
          <p role="alert" className="flex items-center gap-2 border-b border-danger bg-danger-soft px-3 py-2 text-[13px] font-semibold text-danger">
            <TriangleAlert size={16} aria-hidden />
            {describeEvent(failure.type, failure.data).title}. Check the shipment before promising an update.
          </p>
        )}
        <div className={`min-h-0 flex-1 flex-col min-[1180px]:flex ${history ? "hidden" : "flex"}`}>
          <Thread messages={messages} phone={phone} />
          <footer className="border-t border-line bg-card">
            {optedOut ? (
              <p className="flex items-center gap-2 p-4 text-ink-muted"><Ban size={17} aria-hidden />Customer opted out</p>
            ) : (
              <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 font-medium ${taken ? "bg-warning-soft text-on-warning-soft" : ""}`}>
                <span role="status" className="flex items-center gap-2 text-[13px]">
                  {taken ? <><CirclePause size={18} aria-hidden />Bot paused{since && " since " + time(since.createdAt) + " IST"}</>
                    : status === "handed_off" ? <><Headset size={18} className="text-on-warning-soft" aria-hidden />Operator needed</>
                    : <><Bot size={18} className="text-primary" aria-hidden />Take over to reply</>}
                </span>
                <div className="ml-auto flex flex-wrap gap-2">
                  {canCloseChat(conversation) && (
                    <button onClick={close} disabled={disabled} className={secondary}>
                      {action.pending === "close" ? "Closing…" : "Close chat"}
                    </button>
                  )}
                  <button aria-pressed={taken} onClick={toggle} disabled={disabled} className={taken ? secondary : primary}>
                    {taken ? <Bot size={16} aria-hidden /> : <Hand size={16} aria-hidden />}
                    {action.pending === "takeover" ? "Updating…" : taken ? "End takeover" : "Take over"}
                  </button>
                </div>
              </div>
            )}
            {taken && !optedOut && <Reply id={id} draft={draft} enabled={!disabled} refresh={refresh} />}
          </footer>
        </div>
        {history && <div tabIndex={0} role="region" aria-label="Shipment details" className="min-h-0 flex-1 overflow-y-auto min-[1180px]:hidden">
          <Shipment conversation={conversation} current={shipment.data?.shipment.location} />
          <Timeline events={timeline} shipment={shipment} phone={phone} />
        </div>}
      </div>
      {!collapsed && <div tabIndex={0} role="region" aria-label="Shipment details" className="hidden w-[clamp(290px,23vw,360px)] overflow-y-auto border-l border-line bg-card min-[1180px]:block">
        <Shipment conversation={conversation} current={shipment.data?.shipment.location} />
        <Timeline events={timeline} shipment={shipment} phone={phone} />
      </div>}
    </div>
  );
}

export function Detail({ id, draft, back, refreshQueue }: {
  id: string; draft: ReplyDraft; back: () => void; refreshQueue: () => void;
}) {
  const { data, error, refresh } = useResource<ConversationDetail>(conversationUrl(id), 3000);
  return (
    <>
      <button className="flex items-center gap-2 bg-card px-3 font-medium text-primary md:hidden" onClick={back}>
        <ArrowLeft size={16} aria-hidden /> All conversations
      </button>
      <Feedback error={error && "Could not refresh this chat. " + error} retry={refresh} />
      {!data && !error && <Notice>Loading conversation…</Notice>}
      {data && <Conversation data={data} draft={draft} stale={!!error} refresh={() => { refreshQueue(); return refresh(); }} />}
    </>
  );
}
