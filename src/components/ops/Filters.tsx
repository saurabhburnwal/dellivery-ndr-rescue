"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import type { BrandConfig } from "@/lib/agent/types";
import { useResource } from "./api";
import { languages, languageCodes, reasons, shortLang, statuses } from "./data";
import { Feedback } from "./ui";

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
    <label className="relative flex min-w-0 flex-1 items-center sm:max-w-64 sm:min-w-44">
      <Search aria-hidden size={16} className="pointer-events-none absolute left-3 text-ink-muted" />
      <span className="sr-only">Search by AWB</span>
      <input type="search" placeholder="Search by AWB" value={text} onChange={e => setText(e.target.value)}
        className="w-full min-w-0 rounded-lg border border-line bg-surface py-1 pr-2 pl-8" />
    </label>
  );
}

function Filter({ name, value, options }: { name: string; value: string; options: Record<string, string> }) {
  const title = name[0].toUpperCase() + name.slice(1);
  return (
    <label className="relative flex min-w-0 flex-1 items-center sm:w-auto sm:flex-none">
      <span className="sr-only">Filter by {name}</span>
      <select value={value} onChange={e => updateFilter(name, e.target.value)}
        className="w-full min-w-0 appearance-none rounded-lg border border-line bg-card py-1 pr-6 pl-2 font-medium sm:w-32 sm:pl-3">
        <option value="">{title}: All</option>
        {Object.entries(options).map(([key, text]) => <option value={key} key={key}>{text}</option>)}
      </select>
      <ChevronDown size={15} aria-hidden className="pointer-events-none absolute right-2 text-ink-muted" />
    </label>
  );
}

export function Filters({ params, brands }: { params: URLSearchParams; brands: string[] }) {
  const configs = useResource<{ brands: BrandConfig[] }>("/api/ops/brands");
  const brand = params.get("brand") || "";
  const allBrands = [...brands, ...(configs.data?.brands.map(b => b.brand) ?? []), brand].filter(Boolean);
  const lang = params.get("lang") || "";

  return (
    <section aria-label="Conversation filters" className="border-b border-line bg-card px-3 py-3 text-[13px]/[18px] lg:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="flex w-full min-w-0 items-center gap-1 sm:w-auto sm:gap-2">
          <Filter name="status" value={params.get("status") || ""} options={statuses} />
          <Filter name="reason" value={params.get("reason") || ""} options={reasons} />
          <Filter name="brand" value={brand} options={Object.fromEntries(allBrands.sort().map(b => [b, b]))} />
        </div>
        <div role="group" aria-label="Filter by language" className="flex w-full flex-wrap items-center gap-1 sm:w-auto sm:border-l sm:border-line sm:pl-2 xl:mr-auto">
          {(["", ...languageCodes] as const).map(code => (
            <button key={code} aria-pressed={code === lang} onClick={() => updateFilter("lang", code)}
              title={code ? languages[code] : "All languages"}
              className={`rounded-full px-2 py-1 text-xs font-medium ${code === lang ? "bg-primary text-on-primary" : "bg-surface text-ink-muted hover:bg-line"}`}>
              {code ? shortLang(code) : "All"}
            </button>
          ))}
        </div>
        <SearchBox query={params.get("q") || ""} />
      </div>
      {configs.error && <Feedback error={"Brand settings unavailable. " + configs.error} retry={configs.refresh} />}
    </section>
  );
}
