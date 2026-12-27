"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, ExternalLink, QrCode } from "lucide-react";
import { Suspense, useState } from "react";
import { send, useAction, useResource } from "@/components/ops/api";
import { CallActions } from "@/components/ops/CallActions";
import { ChatCode } from "@/components/ops/ChatCode";
import {
  type ConversationDetail, conversationUrl, languages, reasons, shortLang,
} from "@/components/ops/data";
import { Thread } from "@/components/ops/Thread";
import { useMetrics } from "@/components/ops/Metrics";
import {
  card, Feedback, field, Notice, PageHeader, primary, secondary, Status, subtitle, tag,
} from "@/components/ops/ui";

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
    <div className="flex flex-wrap items-center gap-3">
      <button className={secondary} onClick={load} disabled={!!action.pending}>
        <Download size={16} aria-hidden /> {action.pending ? "Loading deliveries…" : "Load open failed deliveries"}
      </button>
      <Feedback error={action.error} success={action.success} />
      {action.success && <Link className="inline-flex items-center text-[13px] font-medium text-primary hover:underline" href="/console">View conversations</Link>}
    </div>
  );
}

type CreateProps = { onCreate: (session: Session) => void; awb?: string };

function PreselectedSession(props: CreateProps) {
  const params = useSearchParams();
  const reason = params.get("reason");
  const language = params.get("language");
  return (
    <CreateSession {...props}
      initialReason={reason && Object.hasOwn(reasons, reason) ? reason : undefined}
      initialLanguage={language && Object.hasOwn(languages, language) ? language : undefined} />
  );
}

function CreateSession({ onCreate, awb, initialReason, initialLanguage = "hi" }: CreateProps & {
  initialReason?: string; initialLanguage?: string;
}) {
  const action = useAction();
  function create(form: HTMLFormElement) {
    const fields = new FormData(form);
    action.run("create", async () => {
      const session = await send<Session>("/api/ops/demo-ndr", {
        reason_code: fields.get("reason_code"), language: fields.get("language"),
      });
      onCreate(session);
    });
  }
  return (
    <form className={card + " flex flex-col gap-4 text-xs font-medium lg:col-span-5"}
      onSubmit={e => { e.preventDefault(); create(e.currentTarget); }}>
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Create test failed delivery</h2>
        <p className={subtitle + " font-normal"}>Create a test shipment and send the agent’s opening message.</p>
      </div>
      <label className="grid gap-1">
        NDR reason
        <select name="reason_code" key={initialReason} defaultValue={initialReason} className={field} disabled={!!action.pending}>
          {Object.entries(reasons).map(([code, reason]) => <option key={code} value={code}>{reason}</option>)}
        </select>
      </label>
      <label className="grid gap-1">
        Customer language
        <select name="language" key={initialLanguage} defaultValue={initialLanguage} className={field} disabled={!!action.pending}>
          {Object.entries(languages).map(([code, lang]) => (
            <option key={code} value={code}>{lang}{({ hi: " — हिन्दी", ta: " — தமிழ்", kn: " — ಕನ್ನಡ" } as Record<string, string>)[code]}</option>
          ))}
        </select>
      </label>
      {awb && (
        <p className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3 text-ink-muted">
          Sample AWB <span className="font-mono text-[13px] text-ink">{awb}</span>
        </p>
      )}
      <Feedback error={action.error} />
      <button type="submit" disabled={!!action.pending} className={primary + " mt-auto"}>
        {action.pending ? "Creating…" : "Create"}
      </button>
    </form>
  );
}

function SessionCard({ session, data, refresh }: {
  session: Session; data?: ConversationDetail; refresh: () => void;
}) {
  const conversation = data?.conversation;
  return (
    <section className={card + " flex min-w-0 flex-col justify-between gap-5 lg:col-span-7"}>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold tracking-tight" aria-live="polite">Test session ready</h2>
          {conversation && <Status value={conversation.status} />}
          <span className="ml-auto font-mono text-[13px] text-ink-muted">{conversation?.awb}</span>
        </div>
        <p className={subtitle}>Scan with your phone camera or open the link to reply as the customer.</p>
      </div>
      <div className="flex flex-col items-center gap-4 rounded-xl border border-line bg-surface p-4 sm:flex-row xl:gap-6">
        <ChatCode url={session.chatUrl} />
        <div className="flex min-w-0 flex-col items-start gap-2">
          <a className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
            href={session.chatUrl} target="_blank" rel="noopener noreferrer">
            Open chat <ExternalLink size={15} aria-hidden />
          </a>
          <p className="font-mono text-xs text-ink-muted select-all">{session.chatUrl}</p>
          {conversation && (
            <div className="flex flex-wrap gap-1">
              <span className={tag + " bg-card!"}>{reasons[conversation.reasonCode]}</span>
              <span className={tag + " bg-card!"}>{shortLang(conversation.lang)}</span>
            </div>
          )}
        </div>
      </div>
      <div className="border-t border-line pt-3">
        <CallActions demo refresh={refresh} id={session.conversationId} reminded={!!conversation?.reminderSentAt}
          disabled={conversation?.status === "opted_out"} />
      </div>
    </section>
  );
}

export default function DemoPage() {
  const [session, setSession] = useState<Session>();
  const metrics = useMetrics();
  const { data, error, refresh } = useResource<ConversationDetail>(session ? conversationUrl(session.conversationId) : null, 3000);
  const createProps: CreateProps = {
    onCreate: next => { setSession(next); void metrics.refresh(); },
    awb: data?.conversation.awb,
  };
  return (
    <>
      <PageHeader title="Demo Panel" description="Create a failed cash-on-delivery order to test the AI agent on your phone." />
      <div className="grid w-full max-w-5xl gap-6 p-4 sm:p-8">
        <div className="grid gap-6 lg:grid-cols-12">
          <Suspense fallback={<CreateSession {...createProps} />}>
            <PreselectedSession {...createProps} />
          </Suspense>
          {session ? (
            <SessionCard key={session.conversationId} session={session} data={data} refresh={refresh} />
          ) : (
            <section className={card + " flex flex-col items-center justify-center gap-3 text-center lg:col-span-7"}>
              <QrCode size={36} className="text-primary" aria-hidden />
              <h2 className="text-lg font-semibold">Customer chat</h2>
              <p className="max-w-xs text-[13px] text-ink-muted">Create a test delivery to get a chat link, QR code and live preview.</p>
            </section>
          )}
        </div>
        {session && (
          <section className="flex max-h-[28rem] min-h-40 flex-col overflow-hidden rounded-xl border border-line bg-card">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
              <h2 className="font-semibold">Live preview</h2>
              <Link href={`/console?id=${encodeURIComponent(session.conversationId)}`} className="inline-flex items-center text-[13px] font-medium text-primary hover:underline">
                View conversation
              </Link>
            </header>
            <Feedback error={error} retry={refresh} />
            {data ? <Thread messages={data.messages} phone={data.conversation.ndr.customer.phone} /> : !error && <Notice>Loading preview…</Notice>}
          </section>
        )}
        <Ingest />
      </div>
    </>
  );
}
