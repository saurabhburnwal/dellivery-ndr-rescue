"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useResource } from "./api";
import type { Metrics } from "./data";
import { Feedback, Notice } from "./ui";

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

function values(m: Metrics) {
  const minutes = m.medianMinutesToResolve;
  const duration = minutes < 1 ? Math.round(minutes * 60) + " sec" : Math.round(minutes) + " min";
  const cost = m.costPerRescueInr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return [
    ["Contacted", m.contacted.toLocaleString("en-IN")],
    ["Resolved", m.resolved.toLocaleString("en-IN")],
    ["Rescued", m.contacted ? Number(m.rescuedPct.toFixed(1)) + "%" : "—"],
    ["Median time to resolve", m.resolved ? duration : "—"],
    ["Cost per rescue", m.resolved ? "₹" + cost : "—"],
  ];
}

export function Kpis() {
  const { data, error, refresh } = useMetrics();
  return (
    <section aria-label="Key metrics" className="border-b border-line bg-card px-3 py-3 lg:px-6">
      <Feedback error={error && "Could not refresh metrics. " + error} retry={refresh} />
      {!error && !data && <Notice>Loading metrics…</Notice>}
      {data && (
        <dl className="grid grid-cols-6 gap-1.5 sm:grid-cols-5 lg:gap-3">
          {values(data).map(([name, value], i) => (
            <div key={name} className={`flex flex-col justify-between gap-1 rounded-lg border border-line bg-surface px-2 py-2 sm:col-span-1 lg:px-3 ${i < 3 ? "col-span-2" : "col-span-3"}`}>
              <dt className="text-xs font-medium text-ink-muted">{name}</dt>
              <dd className={`text-lg font-semibold tracking-tight tabular-nums lg:text-2xl ${name === "Rescued" ? "text-success" : ""}`}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
