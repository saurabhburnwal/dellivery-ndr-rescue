"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useResource } from "./api";
import type { Metrics } from "./data";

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
