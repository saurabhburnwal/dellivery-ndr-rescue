"use client";

import { ArrowLeft, CirclePause, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { canCloseChat } from "@/lib/db/lifecycle";
import { send, useAction, useResource } from "./api";
import { CallDialog } from "./CallActions";
import { ChatDialog } from "./ChatCode";
import { type ConversationDetail, conversationUrl, maskPhone, type ShipmentHistory, time } from "./data";
import type { ReplyDraft } from "./drafts";
import { describeEvent, writeProblem } from "./events";
import { Thread } from "./Thread";
import { Timeline } from "./Timeline";
import { Feedback, field, Notice, primary, SwitchTrack, tag } from "./ui";

function Shipment({ conversation }: { conversation: ConversationDetail["conversation"] }) {
  const { awb, brand, ndr } = conversation;
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-mono text-[15px] font-semibold">{awb}</h2>
        <span className={tag}>{brand}</span>
        <span className="rounded-lg bg-surface-low px-2 py-1 text-xs/[14px] font-semibold text-on-primary-soft">
          COD ₹{ndr.cod_amount.toLocaleString("en-IN")}
        </span>
      </div>
      <p className="text-[13px]/[18px] text-ink-muted">
        {ndr.customer.name} · {maskPhone(ndr.customer.phone)} · {ndr.address.city} {ndr.address.pincode}
      </p>
    </div>
  );
}

function Reply({ id, enabled, optedOut, refresh, draft }: {
  id: string; enabled: boolean; optedOut: boolean; refresh: () => void; draft: ReplyDraft;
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
            placeholder={optedOut ? "Customer opted out" : enabled ? "Reply to customer…" : "Take over to reply"} />
        </label>
        <button disabled={disabled || !text} className={primary} type="submit">
          {action.pending ? "Sending…" : "Send reply"}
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
  const action = useAction();
  const optedOut = conversation.optedOut || status === "opted_out";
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
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-card px-3 py-3 xl:px-6">
        <Shipment conversation={conversation} />
        <div className="flex flex-wrap items-center gap-2">
          <ChatDialog token={conversation.token} />
          <CallDialog id={id} refresh={refresh} disabled={optedOut || stale} />
          <button role="switch" aria-checked={taken} onClick={toggle} disabled={disabled}
            className={`inline-flex items-center gap-3 rounded-lg border px-3 py-1.5 text-[13px]/[18px] font-medium ${taken ? "border-accent bg-warning-soft text-on-warning-soft" : "border-line"}`}>
            Take over <SwitchTrack checked={taken} amber />
          </button>
        </div>
      </header>
      <Feedback error={action.error} />
      {optedOut && (
        <p role="status" className="border-b border-line bg-surface-low px-3 py-2 text-[13px] font-medium xl:px-6">
          Customer opted out. Messages and calls are disabled.
        </p>
      )}
      {taken && !optedOut && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-1 border-b border-accent/40 bg-warning-soft px-3 py-2 text-[13px]/[18px] font-medium text-on-warning-soft xl:px-6">
          <span className="flex items-center gap-2"><CirclePause size={17} aria-hidden />You are replying, bot paused</span>
          {since && <span className="hidden text-xs font-semibold lg:inline">Manual mode active since {time(since.createdAt)} IST</span>}
          {canCloseChat(conversation) && (
            <button className="rounded-lg border px-3 py-1.5" disabled={disabled} onClick={close}>
              Close chat
            </button>
          )}
        </div>
      )}
      {failure && (
        <p role="alert" className="flex items-center gap-2 border-b border-danger bg-danger-soft px-3 py-2 text-[13px] font-semibold text-danger xl:px-6">
          <TriangleAlert size={16} className="shrink-0" aria-hidden />
          {describeEvent(failure.type, failure.data).title}. Check the shipment before promising an update.
        </p>
      )}
      <div className="flex border-b border-line bg-card text-[13px] font-medium xl:hidden">
        <button aria-pressed={!history} onClick={() => setHistory(false)}
          className="min-h-11 flex-1 p-2 aria-pressed:bg-surface-low aria-pressed:text-on-primary-soft">Chat</button>
        <button aria-pressed={history} onClick={() => setHistory(true)}
          className="min-h-11 flex-1 p-2 aria-pressed:bg-surface-low aria-pressed:text-on-primary-soft">Timeline ({eventCount})</button>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className={`min-w-0 flex-1 flex-col xl:flex ${history ? "hidden" : "flex"}`}>
          <Thread messages={messages} phone={conversation.ndr.customer.phone} />
          <Reply id={id} draft={draft} enabled={taken && !disabled} optedOut={optedOut} refresh={refresh} />
        </div>
        <div className={`min-w-0 w-full xl:block xl:w-[270px] ${history ? "" : "hidden"}`}>
          <Timeline events={timeline} shipment={shipment} phone={conversation.ndr.customer.phone} />
        </div>
      </div>
    </>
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
