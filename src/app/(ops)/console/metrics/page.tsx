"use client";

import {
  type Counts, type Metrics, label, languages, reasons, statuses,
} from "@/components/ops/data";
import { Kpis, SourceTable, useMetrics } from "@/components/ops/Metrics";
import { card, Notice, PageHeader } from "@/components/ops/ui";

function Chart({ title, counts, labels }: { title: string; counts: Counts; labels: Record<string, string> }) {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...Object.values(counts));
  return (
    <section className={card}>
      <h2 className="text-lg font-semibold tracking-tight">By {title}</h2>
      {!entries.length && <Notice>No conversations yet.</Notice>}
      <dl className="mt-5 grid gap-4">
        {entries.map(([key, value]) => (
          <div key={key} className="grid grid-cols-[1fr_auto] items-center gap-2">
            <dt className="text-[13px] text-ink-muted">{labels[key] ?? label(key)}</dt>
            <dd className="font-semibold tabular-nums">{value.toLocaleString("en-IN")}</dd>
            <dd aria-hidden className="col-span-full h-2 overflow-hidden rounded-full bg-surface-low">
              <span className="block h-full rounded-full bg-primary" style={{ width: 100 * value / max + "%" }} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Activity({ metrics }: { metrics: Metrics }) {
  const counts = {
    "Awaiting reply": metrics.awaitingReply,
    "Handed off": metrics.handedOff,
    "Opted out": metrics.optedOut,
    "Repeated writes prevented": metrics.repeatedWritesPrevented,
  };
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:col-span-full">
      {Object.entries(counts).map(([name, value]) => (
        <div className={card} key={name}>
          <dt className="text-[13px] text-ink-muted">{name}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{value.toLocaleString("en-IN")}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function MetricsPage() {
  const { data } = useMetrics();
  return (
    <>
      <PageHeader title="Metrics" description="All conversations, grouped by source, status, delivery issue and language." />
      <Kpis />
      {data && (
        <div className="grid items-start gap-5 p-4 sm:p-8 lg:grid-cols-2 xl:grid-cols-3">
          <SourceTable bySource={data.bySource} />
          <Activity metrics={data} />
          <Chart title="status" labels={statuses} counts={data.byStatus} />
          <Chart title="reason" labels={reasons} counts={data.byReason} />
          <Chart title="language" labels={languages} counts={data.byLanguage} />
        </div>
      )}
    </>
  );
}
