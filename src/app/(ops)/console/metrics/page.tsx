"use client";

import { useResource } from "@/components/ops/api";
import {
  type ConversationRow, type Counts, label, languageCounts, languages, reasons, statuses,
} from "@/components/ops/data";
import { Kpis, useMetrics } from "@/components/ops/Metrics";
import { card, Feedback, Notice, PageHeader } from "@/components/ops/ui";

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

function LanguageChart({ counts }: { counts?: Counts }) {
  // The current metrics endpoint groups only by status and reason.
  const { data, error, refresh } = useResource<{ conversations: ConversationRow[] }>(
    counts ? null : "/api/ops/conversations", 15000,
  );
  const grouped = counts ?? (data && languageCounts(data.conversations));
  return (
    <div>
      <Feedback error={error} retry={refresh} />
      {grouped ? <Chart title="language" labels={languages} counts={grouped} /> :
        !error && <Notice>Loading languages…</Notice>}
    </div>
  );
}

export default function MetricsPage() {
  const { data } = useMetrics();
  return (
    <>
      <PageHeader title="Metrics" description="All conversations, grouped by status, delivery issue and language." />
      <Kpis />
      {data && (
        <div className="grid items-start gap-5 p-4 sm:p-8 lg:grid-cols-2 xl:grid-cols-3">
          <Chart title="status" labels={statuses} counts={data.byStatus} />
          <Chart title="reason" labels={reasons} counts={data.byReason} />
          <LanguageChart counts={data.byLanguage} />
        </div>
      )}
    </>
  );
}
