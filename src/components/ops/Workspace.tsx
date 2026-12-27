"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Inbox } from "lucide-react";
import { useResource } from "./api";
import { age, type ConversationList, type ConversationRow, label, languageLabel, reasons } from "./data";
import { Filters, updateFilter } from "./Filters";
import { IssueIcon } from "./Issue";
import { Feedback, Notice, secondary, Status } from "./ui";
import { Detail } from "./Detail";
import { useReplyDraft } from "./drafts";

function select(id: string) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("id", id);
  else url.searchParams.delete("id");
  if (id && !window.matchMedia("(min-width: 768px)").matches) {
    window.history.pushState(null, "", url);
  } else {
    window.history.replaceState(null, "", url);
  }
}

function QueueRow({ row, selected }: { row: ConversationRow; selected: boolean }) {
  const { lastMessage } = row;
  const stamp = lastMessage?.createdAt ?? row.createdAt;
  return (
    <li>
      <button onClick={() => select(row.id)} aria-current={selected ? "true" : undefined}
        className={`flex w-full gap-3 border-l-[3px] py-4 pr-4 pl-3 text-left ${selected ? "border-primary bg-surface-low" : "border-transparent hover:bg-surface"}`}>
        <IssueIcon code={row.reasonCode} />
        <span className="grid min-w-0 flex-1 gap-1.5">
          <span className="flex items-center gap-2">
            <span className="truncate text-[15px] font-semibold tracking-tight">{row.brand}</span>
            <time dateTime={stamp} title={new Date(stamp).toLocaleString()} className="ml-auto shrink-0 text-xs text-ink-muted tabular-nums">{age(stamp)}</time>
          </span>
          <span className="flex flex-wrap items-center gap-x-2 text-[13px] text-ink-muted">
            <span className="font-mono text-xs">{row.awb}</span>· {reasons[row.reasonCode]}
          </span>
          <span className="truncate text-sm text-ink-muted">
            {lastMessage ? label(lastMessage.role) + " · " + lastMessage.text : "No messages yet"}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-ink-muted">
            <Status value={row.status} />
            {row.humanTakeover && <span>Bot paused</span>}
            <span className="ml-auto">{languageLabel(row.lang)}</span>
          </span>
        </span>
      </button>
    </li>
  );
}

function QueuePages({ data, go }: { data: ConversationList; go: (page: number) => void }) {
  const { page, pageSize, total } = data;
  const button = secondary + " min-h-11 min-w-11 px-2!";
  if (page > 1 && !data.conversations.length) {
    return <button className={button} onClick={() => go(1)}>Go to first page</button>;
  }
  if (total <= pageSize) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <nav aria-label="Conversation pages" className="flex flex-wrap items-center justify-between gap-1 border-t border-line p-2">
      <button className={button} disabled={page <= 1} onClick={() => go(page - 1)}>Previous</button>
      <span role="status" className="text-center text-xs tabular-nums md:max-lg:order-first md:max-lg:w-full">
        {first}–{last} of {total}
      </span>
      <button className={button} disabled={last >= total} onClick={() => go(page + 1)}>Next</button>
    </nav>
  );
}

function DetailPane({ id, selected, refresh }: { id?: string; selected: boolean; refresh: () => void }) {
  const draft = useReplyDraft(id);
  if (!id) return null;
  return (
    <section aria-label="Conversation detail" className={`min-w-0 flex-1 flex-col md:flex ${selected ? "flex" : "hidden"}`}>
      <Detail key={id} id={id} draft={draft} back={() => select("")} refreshQueue={refresh} />
    </section>
  );
}

export function Workspace() {
  const params = new URLSearchParams(useSearchParams().toString());
  const selected = params.get("id");
  params.delete("id");
  const query = params.toString();
  const { data, error, refresh } = useResource<ConversationList>(
    "/api/ops/conversations" + (query ? "?" + query : ""), 3000,
  );
  const rows = data?.conversations;
  const queue = useRef<HTMLElement>(null);
  function goToPage(page: number) {
    updateFilter("page", page === 1 ? "" : String(page));
    queue.current?.focus();
    if (queue.current) queue.current.scrollTop = 0;
  }
  // Keep the open thread stable if a newer delivery arrives during a reply.
  const [desktop, setDesktop] = useState(false);
  const [pinned, setPinned] = useState<{ id: string; query: string }>();
  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const resize = () => setDesktop(media.matches);
    resize();
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const fallback = pinned?.query === query ? pinned.id : rows?.[0]?.id;
  useEffect(() => {
    if (fallback) setPinned({ id: fallback, query });
  }, [fallback, query]);
  const current = selected || (desktop ? fallback : undefined);
  const clearFilters = selected ? "/console?id=" + encodeURIComponent(selected) : "/console";

  return (
    <div className="flex h-full min-h-[420px] w-full bg-card">
      <div className={`min-h-0 w-full shrink-0 flex-col border-line md:flex md:w-[clamp(320px,30vw,405px)] md:border-r ${selected ? "hidden" : "flex"}`}>
        <div className="max-h-[76%] shrink-0 overflow-y-auto">
          <div className="flex items-center gap-2.5 px-4 pt-4">
            <h1 className="text-[22px] font-bold tracking-tight">Conversations</h1>
            {data && <span className="rounded-lg bg-surface-low px-2 py-1 text-[13px] font-semibold text-on-primary-soft">{data.total.toLocaleString("en-IN")}</span>}
          </div>
          <Filters params={params} />
        </div>
        <section ref={queue} aria-label="Live conversations" tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <Feedback error={error && "Could not refresh conversations. " + error} retry={refresh} />
          {current && rows && !rows.some(row => row.id === current) && (
            <div className="hidden items-center justify-between gap-2 border-b border-line bg-warning-soft px-4 py-2 text-[13px] text-on-warning-soft md:flex">
              Open chat is outside this list.
              {rows.length > 0 && <button onClick={() => select(rows[0].id)} className="font-semibold underline">View first match</button>}
            </div>
          )}
          {!rows && !error && <Notice>Loading conversations…</Notice>}
          {data?.page === 1 && !data.conversations.length && (
            <div className="flex flex-col items-center pt-10">
              <Inbox size={36} className="text-primary" aria-hidden />
              <Notice>{query ? "No conversations match these filters." : "No conversations yet."}</Notice>
              <Link href={query ? clearFilters : "/console/demo"} className="font-medium text-primary hover:underline">
                {query ? "Clear filters" : "Create a test delivery"}
              </Link>
            </div>
          )}
          <ul className="divide-y divide-line">
            {rows?.map(row => <QueueRow key={row.id} row={row} selected={current === row.id} />)}
          </ul>
        </section>
        {data && <QueuePages data={data} go={goToPage} />}
      </div>
      <DetailPane id={current} selected={!!selected} refresh={refresh} />
      {!current && rows && !rows.length && (
        <div className="hidden flex-1 place-items-center bg-surface md:grid">
          <Notice>Select a conversation to see its messages and shipment timeline.</Notice>
        </div>
      )}
    </div>
  );
}
