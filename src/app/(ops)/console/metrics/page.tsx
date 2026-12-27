"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowUpRight, Ban, ChevronDown, ChevronRight, Clock3, Headset, IndianRupee, Languages, MailOpen,
  MessagesSquare, PackageCheck, PhoneOff, RefreshCw, ShieldCheck,
} from "lucide-react";
import type { Lang } from "@/lib/agent/types";
import {
  type Metrics, languageCodes, languageLabel, languages, reasons, statuses,
} from "@/components/ops/data";
import { IssueIcon, issueCodes } from "@/components/ops/Issue";
import { useMetrics } from "@/components/ops/MetricsProvider";
import { Feedback, Notice, secondary } from "@/components/ops/ui";

const number = (n: number) => n.toLocaleString("en-IN");
function percentage(value: number, total: number) {
  if (!total) return "—";
  const pct = 100 * value / total;
  if (pct > 0 && pct < 0.1) return "<0.1%";
  if (pct < 100 && pct > 99.9) return ">99.9%";
  return Number(pct.toFixed(1)) + "%";
}

function Summary({ data }: { data: Metrics }) {
  const minutes = data.medianMinutesToResolve;
  const duration = minutes < 1 ? Math.round(minutes * 60) + " sec" : Math.round(minutes) + " min";
  const cost = data.costPerRescueInr?.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <section aria-label="Key metrics" className="grid gap-4 lg:grid-cols-[1.05fr_2fr]">
      <div className="relative isolate overflow-hidden rounded-2xl bg-linear-to-br from-primary to-(--background-color-on-primary-soft) px-6 py-5 text-on-primary">
        <div aria-hidden className="absolute inset-y-0 right-0 -z-10 grid w-[37%] place-items-center">
          <div className="grid size-16 place-items-center rounded-full border border-on-primary/35 bg-on-primary/15 shadow-(--rescue-rings)">
            <PackageCheck size={32} strokeWidth={1.6} />
          </div>
        </div>
        <h2 className="text-[15px] font-medium">Rescue rate</h2>
        <p className="my-1 text-[40px] leading-tight font-bold tracking-tight tabular-nums">{percentage(data.rescuedReplies, data.replied)}</p>
        <p className="text-sm">{data.replied ? `${number(data.rescuedReplies)} of ${number(data.replied)} who replied` : "No replies yet"}</p>
      </div>
      <dl className="desk-panel grid grid-cols-3 items-stretch divide-x divide-line py-4 sm:py-5">
        {[
          { Icon: Clock3, name: "Median time to resolve", value: data.resolved ? duration : "—", tint: "bg-warning-soft text-on-warning-soft" },
          { Icon: IndianRupee, name: "Cost per rescue", value: cost ? "₹" + cost : "—", tint: "bg-success-soft text-success" },
          { Icon: ShieldCheck, name: "Repeated writes prevented", value: number(data.repeatedWritesPrevented), tint: "bg-surface-low text-primary" },
        ].map(({ Icon, name, value, tint }) => (
          <div key={name} className="flex flex-col justify-between gap-1 px-2.5 sm:px-6">
            <dt className="text-[13px] font-medium text-ink-muted sm:text-sm">
              <span className={`mb-2 grid size-9 place-items-center rounded-xl ${tint}`}><Icon size={19} aria-hidden /></span>
              {name}
            </dt>
            <dd className="text-xl font-bold tracking-tight tabular-nums sm:text-[28px] sm:leading-9">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[13px] text-ink-muted tabular-nums lg:col-span-full">
        {number(data.contacted)} contacted · {number(data.contacted - data.replied)} not answered yet
        {" "}· {number(data.resolved)} rescued, {percentage(data.resolved, data.contacted)} of contacted
      </p>
    </section>
  );
}

const palette = { en: "indigo", hi: "teal", ta: "gold", kn: "sky", hinglish: "pink" };
const chartColor = (color: string) => `var(--chart-${color})`;

function LanguageMix({ data }: { data: Metrics }) {
  const [highlight, setHighlight] = useState<Lang>();
  const rows = languageCodes.map(code => ({
    code, count: data.byLanguage[code] ?? 0, color: chartColor(palette[code]),
  })).sort((a, b) => b.count - a.count);
  const total = data.contacted;
  const selected = rows.find(row => row.code === highlight);
  return (
    <section className="desk-panel flex flex-col p-5 sm:p-6">
      <h2 className="text-lg font-semibold tracking-tight">Conversations by language</h2>
      <div className="mt-5 flex flex-1 flex-col items-center gap-4 sm:flex-row sm:gap-6 lg:max-xl:gap-3">
        <div className="relative grid aspect-square w-40 shrink-0 place-items-center sm:w-[35%] sm:max-w-52">
          <svg viewBox="0 0 120 120" className="absolute inset-0 size-full -rotate-90" fill="none" strokeWidth="15">
            <circle cx="60" cy="60" r="51" stroke="var(--color-surface)" />
            {!!total && rows.map(({ code, count, color }, i) => {
              const offset = rows.slice(0, i).reduce((sum, row) => sum + row.count, 0);
              const length = count * 100 / total;
              // Keep gaps smaller than the segment, even for a single conversation.
              const gap = count === total ? 0 : Math.min(length * 0.15, 0.55);
              return count > 0 && (
                <Link key={code} href={`/console?lang=${code}`} tabIndex={-1} aria-hidden
                  onMouseEnter={() => setHighlight(code)} onMouseLeave={() => setHighlight(undefined)}>
                  <circle cx="60" cy="60" r="51" pathLength={100} stroke={color}
                    strokeDasharray={`${length - gap} 100`} strokeDashoffset={-offset * 100 / total}
                    opacity={highlight && highlight !== code ? 0.3 : 1} className="transition-opacity" />
                </Link>
              );
            })}
          </svg>
          <div className="pointer-events-none text-center" aria-hidden>
            <p className="text-2xl font-bold tracking-tight tabular-nums xl:text-3xl">{selected ? percentage(selected.count, total) : number(total)}</p>
            <span className="text-[13px] text-ink-muted">{selected ? languages[selected.code] : "Total"}</span>
          </div>
        </div>
        <ul className="w-full min-w-0 flex-1 divide-y divide-line">
          {rows.map(({ code, count, color }) => (
            <li key={code}>
              <Link href={`/console?lang=${code}`} title={`View ${languages[code]} conversations`}
                className="group flex min-h-12 items-center gap-2 rounded-lg py-2 text-sm hover:bg-surface"
                onMouseEnter={() => setHighlight(code)} onMouseLeave={() => setHighlight(undefined)}
                onFocus={() => setHighlight(code)} onBlur={() => setHighlight(undefined)}>
                <span aria-hidden style={{ backgroundColor: color }} className="size-2.5 shrink-0 rounded-full" />
                <span className="mr-auto font-medium group-hover:text-primary">
                  {languageLabel(code)}
                </span>
                <span className="font-semibold tabular-nums">{number(count)}</span>
                <span className="w-14 text-right text-[13px] text-ink-muted tabular-nums">{percentage(count, total)}</span>
                <ChevronRight size={14} className="text-ink-muted group-hover:text-primary" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Issues({ data }: { data: Metrics }) {
  const [language, setLanguage] = useState<Lang | "">("");
  const counts = language ? data.reasonsByLanguage[language] ?? {} : data.byReason;
  const total = language ? data.byLanguage[language] ?? 0 : data.contacted;
  const rows = issueCodes.map(code => ({ code, count: counts[code] ?? 0 })).sort((a, b) => b.count - a.count);
  return (
    <section className="desk-panel flex flex-col p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">Delivery issues</h2>
        <label className="relative flex items-center">
          <Languages size={16} aria-hidden className="pointer-events-none absolute left-3 text-ink-muted" />
          <select aria-label="Delivery issues by language" value={language} onChange={e => setLanguage(e.target.value as Lang | "")}
            className="appearance-none rounded-lg border border-line bg-card py-2 pr-7 pl-9 text-[13px] font-medium">
            <option value="">All languages</option>
            {languageCodes.map(code => <option key={code} value={code}>{languageLabel(code)}</option>)}
          </select>
          <ChevronDown size={14} aria-hidden className="pointer-events-none absolute right-2" />
        </label>
      </div>
      <p className="mt-1 text-[13px] text-ink-muted" aria-live="polite">Share of {number(total)} {language && languages[language] + " "}{total === 1 ? "conversation" : "conversations"}</p>
      {total ? (
        <ul className="mt-2 flex flex-1 flex-col justify-between">
          {rows.map(({ code, count }) => (
            <li key={code}>
              <Link href={`/console?reason=${code}${language && "&lang=" + language}`}
                className="group flex items-center gap-3 rounded-lg py-2 hover:bg-surface">
                <IssueIcon code={code} small />
                <div className="flex-1">
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="mr-auto font-medium group-hover:text-primary">{reasons[code]}</span>
                    <span className="font-semibold tabular-nums">{number(count)}</span>
                    <span className="w-14 text-right text-[13px] text-ink-muted tabular-nums">{percentage(count, total)}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-low" aria-hidden>
                    <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: 100 * count / total + "%" }} />
                  </div>
                </div>
                <ChevronRight size={14} aria-hidden className="text-ink-muted group-hover:text-primary" />
              </Link>
            </li>
          ))}
        </ul>
      ) : <Notice>No conversations in this language yet.</Notice>}
    </section>
  );
}

const statusColors: Record<string, string> = {
  active: "indigo", awaiting_confirmation: "purple", resolved: "teal", rto: "pink",
  opted_out: "slate", handed_off: "gold", closed: "slate", no_reply: "sky",
};

function Activity({ data }: { data: Metrics }) {
  const entries = Object.entries(data.byStatus).sort((a, b) => b[1] - a[1]);
  return (
    <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
      <section className="desk-panel p-5 sm:p-6">
        <h2 className="text-lg font-semibold tracking-tight">Current status</h2>
        {!entries.length && <Notice>No conversations yet.</Notice>}
        <div className="my-5 flex h-3 overflow-hidden rounded-full" aria-hidden>
          {entries.map(([key, count]) => <span key={key} style={{ flex: count, background: chartColor(statusColors[key]) }} />)}
        </div>
        <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          {entries.map(([key, count]) => (
            <Link key={key} href={`/console?status=${key}`} className="flex items-center gap-2 rounded-md py-1.5 hover:text-primary">
              <span className="size-2 shrink-0 rounded-full" style={{ background: chartColor(statusColors[key]) }} />
              {statuses[key as keyof typeof statuses]} <span className="ml-auto font-semibold tabular-nums">{number(count)}</span>
              <ArrowUpRight size={14} aria-hidden />
            </Link>
          ))}
        </div>
      </section>
      <section className="desk-panel p-5 sm:p-6">
        <h2 className="text-lg font-semibold tracking-tight">Follow-up &amp; safeguards</h2>
        <dl className="mt-3 divide-y divide-line">
          {[
            { name: "Awaiting reply", count: data.awaitingReply, Icon: MailOpen },
            { name: "Handed off", count: data.handedOff, Icon: Headset },
            { name: "No reply", count: data.noReply, Icon: PhoneOff },
            { name: "Opted out", count: data.optedOut, Icon: Ban },
          ].map(({ name, count, Icon }) => (
            <div key={name} className="flex flex-wrap items-center gap-2 py-2">
              <dt className="flex items-center gap-2"><Icon size={16} className="text-ink-muted" aria-hidden />{name}</dt>
              <dd className="ml-auto font-semibold tabular-nums">{number(count)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

const sources = [
  ["feed", "Live feed"], ["demo", "Demo"], ["eval", "Judge API"],
] as const;

function SourceTable({ bySource }: Pick<Metrics, "bySource">) {
  return (
    <section className="desk-panel min-w-0 overflow-x-auto p-3 sm:p-6">
      <table className="w-full text-right text-xs tabular-nums sm:text-sm">
        <caption className="mb-3 text-left text-lg font-semibold tracking-tight">By source</caption>
        <thead className="text-ink-muted [&_th]:pb-2 [&_th]:pl-1">
          <tr>
            <th scope="col" className="pl-0! text-left">Source</th>
            <th scope="col" className="whitespace-nowrap">Contacted</th>
            <th scope="col" className="whitespace-nowrap">Replied</th>
            <th scope="col" className="whitespace-nowrap">Rescued</th>
            <th scope="col">Rescued <span className="max-sm:block">% of replied</span></th>
          </tr>
        </thead>
        <tbody>
          {sources.map(([key, name]) => {
            const { contacted, replied, resolved, rescuedReplies } = bySource[key];
            return (
              <tr key={key} className="border-t border-line">
                <th scope="row" className="py-2 text-left font-medium">{name}</th>
                <td>{number(contacted)}</td>
                <td>{number(replied)}</td>
                <td>{number(resolved)}</td>
                <td>{percentage(rescuedReplies, replied)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-3 text-[13px] text-ink-muted">
        The pilot counts each chat it creates as contacted, but fewer customers reply because it does not send the link by SMS or WhatsApp.
      </p>
    </section>
  );
}

export default function MetricsPage() {
  const { data, error, refresh } = useMetrics();
  const [refreshing, setRefreshing] = useState(false);
  async function reload() {
    setRefreshing(true);
    try { await refresh(); } finally { setRefreshing(false); }
  }
  return (
    <div className="mx-auto grid max-w-[1400px] gap-5 p-4 sm:p-7 xl:p-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="desk-title">Rescue metrics</h1>
        <div className="flex items-center gap-3 text-sm text-ink-muted">
          <span className="max-[390px]:hidden">All time</span>
          <button className={secondary} disabled={refreshing} onClick={reload}>
            <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} aria-hidden />Refresh
          </button>
        </div>
      </header>
      <Feedback error={error && "Could not refresh metrics. " + error} retry={refresh} />
      {!error && !data && <Notice>Loading metrics…</Notice>}
      {data && <>
        <Summary data={data} />
        {data.contacted ? <>
          <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
            <LanguageMix data={data} />
            <Issues data={data} />
          </div>
        </> : (
          <section className="desk-panel grid justify-items-center gap-4 p-10 text-center">
            <MessagesSquare size={36} className="text-primary" aria-hidden />
            <h2 className="text-lg font-semibold">No conversations yet</h2>
            <Link href="/console/demo" className={secondary}>Create a test delivery <ArrowUpRight size={16} aria-hidden /></Link>
          </section>
        )}
        <Activity data={data} />
        <SourceTable bySource={data.bySource} />
      </>}
    </div>
  );
}
