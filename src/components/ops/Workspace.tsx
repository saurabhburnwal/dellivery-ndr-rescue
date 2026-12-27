"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useResource } from "./api";
import { age, type ConversationList, type ConversationRow, label, reasons, shortLang } from "./data";
import { Filters } from "./Filters";
import { Kpis } from "./Metrics";
import { Feedback, Notice, Status, tag } from "./ui";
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
        className={`flex w-full flex-col gap-1 p-3 text-left transition-colors duration-120 ${selected ? "md:bg-surface-low" : "hover:bg-surface"}`}>
        <span className="flex w-full items-center gap-2 text-xs font-medium text-ink-muted">
          <span className="font-mono text-[13px]/[18px] text-ink">{row.awb}</span>
          <span className="truncate">{row.brand}</span>
          <time dateTime={stamp} title={new Date(stamp).toLocaleString()} className="ml-auto shrink-0 tabular-nums">{age(stamp)}</time>
        </span>
        <span className="flex flex-wrap gap-1">
          <span className={tag}>{reasons[row.reasonCode]}</span>
          <span className={tag}>{shortLang(row.lang)}</span>
          <Status value={row.status} />
          {row.humanTakeover && <span className={tag}>Bot paused</span>}
        </span>
        <span className="w-full truncate text-[13px]/[18px] text-ink-muted">
          {lastMessage ? label(lastMessage.role) + " · " + lastMessage.text : "No messages yet"}
        </span>
      </button>
    </li>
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
  // Remember brands seen in the queue even when the next filter excludes them.
  const [brands, setBrands] = useState<string[]>([]);
  useEffect(() => {
    if (data) setBrands(previous => [...new Set([...previous, ...data.conversations.map(row => row.brand)])]);
  }, [data]);
  const rows = data?.conversations;
  // Keep the open thread stable if a newer delivery arrives during a reply.
  const [desktop, setDesktop] = useState(false);
  const [pinned, setPinned] = useState<string>();
  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const resize = () => setDesktop(media.matches);
    resize();
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const fallback = pinned ?? rows?.[0]?.id;
  useEffect(() => setPinned(fallback), [fallback]);
  const current = selected || (desktop ? fallback : undefined);
  const clearFilters = selected ? "/console?id=" + encodeURIComponent(selected) : "/console";

  return (
    <div className={`flex h-full flex-col ${selected ? "min-h-[520px]" : "min-h-[630px]"}`}>
      <h1 className="sr-only">Conversations</h1>
      <div className={selected ? "hidden md:block" : ""}>
        <Kpis />
        <Filters params={params} brands={brands} />
      </div>
      <div className="flex min-h-0 flex-1">
        <section aria-label="Live conversations" tabIndex={0}
          className={`w-full shrink-0 overflow-y-auto border-r border-line bg-card md:block md:w-[34%] md:max-w-[410px] ${selected ? "hidden" : ""}`}>
          <Feedback error={error && "Could not refresh conversations. " + error} retry={refresh} />
          {data && data.total > data.conversations.length && (
            <p className="px-3 pt-3 text-xs text-ink-muted">Showing {data.conversations.length} of {data.total}</p>
          )}
          {!rows && !error && <Notice>Loading conversations…</Notice>}
          {rows?.length === 0 && (
            <div className="flex flex-col items-center">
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
        <DetailPane id={current} selected={!!selected} refresh={refresh} />
        {!current && rows && !rows.length && (
          <div className="hidden flex-1 place-items-center md:grid">
            <Notice>Select a conversation to see its messages and shipment timeline.</Notice>
          </div>
        )}
      </div>
    </div>
  );
}
