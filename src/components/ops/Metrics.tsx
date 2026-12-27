"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useResource } from "./api";
import type { Metrics } from "./data";
import { card, Feedback, Notice, subtitle } from "./ui";

const MetricsContext = createContext<ReturnType<typeof useResource<Metrics>> | null>(null);

export function MetricsProvider({ children }: { children: ReactNode }) {
  const result = useResource<Metrics>("/api/ops/metrics", 15000);
  return <MetricsContext.Provider value={result}>{children}</MetricsContext.Provider>;
}

export function useMetrics() {
  const metrics = useContext(MetricsContext);
  if (!metrics) throw new Error("MetricsProvider is missing");
  return metrics;
}

function percent(value: number) {
  return Number(value.toFixed(1)) + "%";
}

function values(m: Metrics) {
  const minutes = m.medianMinutesToResolve;
  const duration = minutes < 1 ? Math.round(minutes * 60) + " sec" : Math.round(minutes) + " min";
  const cost = m.costPerRescueInr?.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return [
    ["Contacted", m.contacted.toLocaleString("en-IN")],
    ["Replied", m.replied.toLocaleString("en-IN")],
    ["Rescued", m.resolved.toLocaleString("en-IN"), (m.contacted ? percent(m.rescuedPct) : "—") + " of contacted"],
    ["Rescued of replied", m.replied ? percent(m.rescuedOfRepliedPct) : "—"],
    ["Median time to resolve", m.resolved ? duration : "—"],
    ["Cost per rescue", cost ? "₹" + cost : "—"],
  ];
}

export function Kpis() {
  const { data, error, refresh } = useMetrics();
  return (
    <section aria-label="Key metrics" className="border-b border-line bg-card px-3 py-3 lg:px-6">
      <Feedback error={error && "Could not refresh metrics. " + error} retry={refresh} />
      {!error && !data && <Notice>Loading metrics…</Notice>}
      {data && (
        <dl className="grid grid-cols-3 gap-1.5 lg:grid-cols-6 xl:gap-3">
          {values(data).map(([name, value, note]) => (
            <div key={name} className="row-span-2 grid min-w-0 grid-rows-subgrid gap-0 rounded-lg border border-line bg-surface p-2 xl:px-3">
              <dt className="text-xs font-medium text-ink-muted">{name}</dt>
              <dd className={`text-lg font-semibold tracking-tight tabular-nums lg:text-2xl ${name === "Rescued" ? "text-success" : ""}`}>
                {value}
                {note && <span className="block text-xs font-normal tracking-normal text-ink-muted">{note}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

const sources = [
  ["feed", "Live feed"], ["demo", "Demo"], ["eval", "Judge API"],
] as const;

export function SourceTable({ bySource }: Pick<Metrics, "bySource">) {
  return (
    <section className={card + " min-w-0 max-sm:px-2! lg:col-span-full"}>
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
            const { contacted, replied, resolved } = bySource[key];
            return (
              <tr key={key} className="border-t border-line">
                <th scope="row" className="py-2 text-left font-medium">{name}</th>
                <td>{contacted.toLocaleString("en-IN")}</td>
                <td>{replied.toLocaleString("en-IN")}</td>
                <td>{resolved.toLocaleString("en-IN")}</td>
                <td>{replied ? percent(100 * resolved / replied) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className={subtitle}>
        The pilot counts each chat it creates as contacted, but fewer customers reply because it does not send the link by SMS or WhatsApp.
      </p>
    </section>
  );
}
