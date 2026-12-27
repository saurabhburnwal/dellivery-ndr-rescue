"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { useResource } from "./api";
import { type BrandDirectory, languageLabel, languageCodes, reasons, statuses } from "./data";
import { useMetrics } from "./MetricsProvider";
import { Feedback, field } from "./ui";

export function updateFilter(name: string, value: string) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(name, value);
  else url.searchParams.delete(name);
  if (name !== "page") url.searchParams.delete("page");
  window.history.replaceState(null, "", url);
}

function SearchBox({ query }: { query: string }) {
  const [text, setText] = useState(query);
  useEffect(() => setText(query), [query]);
  useEffect(() => {
    if (text === query) return;
    const timer = setTimeout(() => updateFilter("q", text), 250);
    return () => clearTimeout(timer);
  }, [text, query]);

  return (
    <label className="relative flex min-w-0 flex-1 items-center">
      <Search aria-hidden size={17} className="pointer-events-none absolute left-3 text-ink-muted" />
      <span className="sr-only">Search by AWB, brand or name</span>
      <input type="search" placeholder="AWB, brand or name" value={text} onChange={e => setText(e.target.value)}
        className={field + " h-10 bg-surface! pl-9!"} />
    </label>
  );
}

const languageOptions = Object.fromEntries(languageCodes.map(code => [code, languageLabel(code)]));
const quick = { "": "All", handed_off: "Handed off", active: "Active" };

export function Filters({ params }: { params: URLSearchParams }) {
  const configs = useResource<BrandDirectory>("/api/ops/brands");
  const [open, setOpen] = useState(false);
  const metrics = useMetrics().data;
  const brand = params.get("brand") || "";
  const brands = [...(configs.data?.shipmentBrands ?? []), ...(configs.data?.brands.map(b => b.brand) ?? []), brand].filter(Boolean);
  const options: Record<string, Record<string, string>> = {
    status: statuses, reason: reasons, lang: languageOptions,
    brand: Object.fromEntries(brands.sort().map(b => [b, b])),
  };
  const titles: Record<string, string> = { status: "Status", reason: "Issue", lang: "Language", brand: "Brand" };
  const status = params.get("status") || "";
  const extra = Object.keys(options).filter(name => params.get(name) && (name !== "status" || !Object.hasOwn(quick, status)));

  return (
    <section aria-label="Conversation filters" className="border-b border-line px-4 pt-3">
      <div className="flex gap-2">
        <SearchBox query={params.get("q") || ""} />
        <button aria-label="Filters" title="Filters" aria-expanded={open} aria-controls="queue-filters"
          onClick={() => setOpen(!open)}
          className="flex h-10 items-center justify-center gap-1 rounded-lg border border-line px-3 hover:bg-surface aria-expanded:bg-surface-low aria-expanded:text-primary">
          <SlidersHorizontal size={17} aria-hidden />
          {!!extra.length && <span className="font-semibold text-primary">{extra.length}</span>}
        </button>
      </div>
      <div id="queue-filters" hidden={!open}>
        <div className="grid grid-cols-2 gap-2 py-3">
          {Object.entries(options).map(([name, choices]) => (
            <label key={name} className="grid gap-1 text-xs font-medium text-ink-muted">
              {titles[name]}
              <span className="relative flex items-center">
                <select className={field + " truncate appearance-none pr-6! pl-2! text-[13px]! text-ink"} value={params.get(name) || ""}
                  onChange={e => updateFilter(name, e.target.value)}>
                  <option value="">All</option>
                  {Object.entries(choices).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <ChevronDown size={14} className="pointer-events-none absolute right-2" aria-hidden />
              </span>
            </label>
          ))}
        </div>
        {configs.error && <Feedback error={"Brands unavailable. " + configs.error} retry={configs.refresh} />}
      </div>
      {!open && !!extra.length && (
        <div className="flex flex-wrap gap-1 pt-2">
          {extra.map(name => (
            <button key={name} onClick={() => updateFilter(name, "")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-surface-low px-2 py-1 text-[13px] font-medium text-on-primary-soft">
              <span className="sr-only">Remove {titles[name]} filter</span>
              {options[name][params.get(name)!] ?? params.get(name)} <X size={14} aria-hidden />
            </button>
          ))}
        </div>
      )}
      <div role="group" aria-label="Conversation status" className="flex gap-5 text-[13px] font-medium text-ink-muted">
        {Object.entries(quick).map(([key, title]) => (
          <button key={key} onClick={() => updateFilter("status", key)} aria-pressed={status === key}
            className="flex min-h-11 items-center gap-1.5 border-b-2 border-transparent pt-1 hover:text-primary aria-pressed:border-primary aria-pressed:text-primary">
            {title}
            {key === "handed_off" && !!metrics?.byStatus.handed_off && !["reason", "brand", "lang", "q"].some(k => params.get(k)) &&
              <span className="rounded-md bg-warning-soft px-1.5 text-xs font-semibold text-on-warning-soft">{metrics.byStatus.handed_off}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}
