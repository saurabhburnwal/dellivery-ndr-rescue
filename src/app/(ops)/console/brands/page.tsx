"use client";

import Link from "next/link";
import {
  ArrowUpRight, BriefcaseBusiness, Check, ChevronRight, CreditCard, Languages, MapPin, Plus, RotateCcw,
  Search, Smile, Store, Truck, Undo2, X,
} from "lucide-react";
import { useRef, useState } from "react";
import type { BrandConfig } from "@/lib/agent/types";
import { send, useAction, useResource } from "@/components/ops/api";
import { type BrandDirectory, initials, languageCodes, languageLabel } from "@/components/ops/data";
import { Feedback, field, Notice, primary, secondary, SwitchTrack } from "@/components/ops/ui";

const actions = [
  { code: "reattempt", Icon: Truck, name: "Reschedule delivery" },
  { code: "address", Icon: MapPin, name: "Correct address" },
  { code: "payment_mode", Icon: CreditCard, name: "Switch to prepaid" },
  { code: "rto", Icon: Undo2, name: "Return to sender" },
] as const;
const tones = [
  { code: "friendly", name: "Friendly", Icon: Smile, example: "Hi Sam! We missed you." },
  { code: "formal", name: "Formal", Icon: BriefcaseBusiness, example: "Hello Sam, we missed you." },
] as const;

function defaults(brand: string): BrandConfig {
  return { brand, tone: "friendly", languages: languageCodes, allowedActions: [...actions.map(a => a.code), "opt_out"] };
}

function toggle<T>(values: T[], value: T) {
  return values.includes(value) ? values.filter(v => v !== value) : [...values, value];
}

function Monogram({ name }: { name: string }) {
  const colors = ["bg-primary-soft text-on-primary-soft", "bg-warning-soft text-on-warning-soft", "bg-success-soft text-success",
    "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300", "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300"];
  const color = colors[Array.from(name).reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % colors.length];
  return <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-xl font-semibold ${color}`}>{initials(name)}</span>;
}

function Settings({ config, edit, busy }: { config: BrandConfig; edit: (config: BrandConfig) => void; busy: boolean }) {
  const { brand, tone, allowedActions, languages: enabled } = config;
  return (
    <div className="grid gap-6 p-5 sm:px-7">
      <fieldset disabled={busy}>
        <legend className="mb-3 font-semibold">Agent tone</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {tones.map(({ code, Icon, name, example }) => (
            <button key={code} aria-pressed={tone === code} onClick={() => edit({ ...config, tone: code })}
              className="flex items-start gap-3 rounded-xl border border-line p-4 text-left hover:bg-surface aria-pressed:border-primary aria-pressed:bg-surface-low">
              <Icon size={20} className="text-primary" aria-hidden />
              <span className="grid flex-1 gap-1">
                <span className="font-semibold">{name}</span>
                <span className="text-[13px] text-ink-muted">“{example}”</span>
              </span>
              {tone === code && <Check size={17} className="text-primary" aria-hidden />}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend className="mb-2 font-semibold">Allowed actions</legend>
        <div className="grid gap-x-7 sm:grid-cols-2">
          {actions.map(({ code, name, Icon }) => (
            <button key={code} role="switch" aria-label={`${name} for ${brand}`} aria-checked={allowedActions.includes(code)}
              className="flex items-center justify-between gap-2 border-b border-line py-3 text-left hover:text-primary"
              onClick={() => edit({ ...config, allowedActions: toggle(allowedActions, code) })}>
              <Icon size={18} className="text-ink-muted" aria-hidden />
              <span className="mr-auto">{name}</span><SwitchTrack checked={allowedActions.includes(code)} />
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend className="mb-3 flex items-center gap-2 font-semibold"><Languages size={18} aria-hidden />Languages</legend>
        <div className="flex flex-wrap gap-2">
          {languageCodes.map(lang => (
            <button key={lang} aria-pressed={enabled.includes(lang)}
              onClick={() => edit({ ...config, languages: toggle(enabled, lang) })}
              className="flex min-h-10 items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-[13px] font-medium text-ink-muted hover:bg-surface aria-pressed:border-primary/30 aria-pressed:bg-surface-low aria-pressed:text-on-primary-soft">
              {enabled.includes(lang) && <Check size={14} aria-hidden />}{languageLabel(lang)}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-ink-muted">
          <label className="flex items-center gap-2">Default
            <select className="rounded-lg border border-line bg-card p-1.5 text-ink" disabled={!enabled.length} value={enabled[0] ?? "en"}
              onChange={e => {
                const first = enabled.find(code => code === e.target.value);
                if (first) edit({ ...config, languages: [first, ...enabled.filter(code => code !== first)] });
              }}>
              {(enabled.length ? enabled : ["en" as const]).map(lang => <option key={lang} value={lang}>{languageLabel(lang)}</option>)}
            </select>
          </label>
          <span>Used when the customer has no preference.</span>
        </div>
      </fieldset>
    </div>
  );
}

function Editor({ initial }: { initial: BrandDirectory }) {
  const [saved, setSaved] = useState(() => new Map(initial.brands.map(row => [row.brand, row])));
  const [drafts, setDrafts] = useState(new Map<string, BrandConfig>());
  const names = [...new Set([...saved.keys(), ...initial.shipmentBrands, ...drafts.keys()])];
  const [selected, setSelected] = useState(names[0]);
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const action = useAction();
  const busy = !!action.pending;
  const duplicate = names.includes(name.trim());
  const matches = names.filter(n => n.toLowerCase().includes(search.trim().toLowerCase()));
  const config = selected && (drafts.get(selected) ?? saved.get(selected) ?? defaults(selected));
  const state = (brand: string) => drafts.has(brand) ? "Unsaved" : saved.has(brand) ? "Custom" : "Default";

  function edit(row: BrandConfig) {
    action.clear();
    const previous = saved.get(row.brand) ?? defaults(row.brand);
    const changed = previous.tone !== row.tone || previous.languages.join() !== row.languages.join()
      || [...previous.allowedActions].sort().join() !== [...row.allowedActions].sort().join();
    const updated = new Map(drafts);
    if (changed || (!saved.has(row.brand) && !initial.shipmentBrands.includes(row.brand))) updated.set(row.brand, row);
    else updated.delete(row.brand);
    setDrafts(updated);
  }

  function add() {
    const brand = name.trim();
    if (!brand || duplicate) return;
    edit(defaults(brand));
    setSelected(brand);
    setSearch("");
    setName("");
    dialog.current?.close();
  }

  function discard() {
    action.clear();
    setDrafts(previous => {
      const updated = new Map(previous);
      updated.delete(selected);
      return updated;
    });
    if (!saved.has(selected) && !initial.shipmentBrands.includes(selected)) setSelected(names.find(n => n !== selected) ?? "");
  }

  function save(changes: BrandConfig[]) {
    action.run("save", async () => {
      for (const config of changes) {
        await send("/api/ops/brands", config, "PUT");
        setSaved(previous => new Map(previous).set(config.brand, config));
        setDrafts(previous => {
          const updated = new Map(previous);
          updated.delete(config.brand);
          return updated;
        });
      }
      return changes.length === 1 ? `${changes[0].brand} saved.` : "Brand changes saved.";
    });
  }

  const addButton = (
    <button className={primary + " min-h-10"} disabled={busy} onClick={() => dialog.current?.showModal()}>
      <Plus size={17} aria-hidden />Add brand
    </button>
  );
  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="desk-title mr-auto">Brands</h1>
        {drafts.size > 1 && <button className={secondary} disabled={busy} onClick={() => save([...drafts.values()])}>Save all ({drafts.size})</button>}
        {!!names.length && addButton}
      </header>
      <dialog ref={dialog} aria-labelledby="new-brand" className="m-auto w-[min(90vw,26rem)] rounded-2xl bg-card p-6 text-ink shadow-lg backdrop:bg-call-dark/45">
        <form onSubmit={e => { e.preventDefault(); add(); }} className="grid gap-5">
          <div className="flex items-center justify-between">
            <h2 id="new-brand" className="text-xl font-semibold">Add brand</h2>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close"><X size={18} aria-hidden /></button>
          </div>
          <label className="grid gap-2 font-medium">Brand name
            <input autoFocus required className={field} value={name} onChange={e => setName(e.target.value)} placeholder="Use the name on the shipment" />
          </label>
          {duplicate && <p role="status" className="text-sm text-ink-muted">This brand is already in the list.</p>}
          <button disabled={busy || !name.trim() || duplicate} className={primary} type="submit">Set up brand <ChevronRight size={16} aria-hidden /></button>
        </form>
      </dialog>
      {config ? (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(260px,28%)_1fr] lg:gap-6">
          <section aria-label="Brand directory" className="desk-panel hidden overflow-hidden lg:block">
            <div className="p-4">
              <label className="relative flex items-center">
                <Search size={17} className="pointer-events-none absolute left-3 text-ink-muted" aria-hidden />
                <input className={field + " bg-surface! pl-9!"} type="search" aria-label="Search brands" placeholder="Search brands" value={search} onChange={e => setSearch(e.target.value)} />
              </label>
            </div>
            <div className="max-h-[calc(100dvh-18rem)] min-h-32 overflow-y-auto px-2 pb-2">
              {!matches.length && <Notice>No brands found.</Notice>}
              {matches.map(brand => (
                <button key={brand} onClick={() => setSelected(brand)} aria-current={brand === selected ? "true" : undefined}
                  className="flex w-full items-center gap-3 rounded-xl p-3 text-left hover:bg-surface aria-[current]:bg-surface-low aria-[current]:text-primary">
                  <Monogram name={brand} />
                  <span className="grid flex-1 gap-1">
                    <span className="font-semibold">{brand}</span>
                    <span className={`text-xs ${drafts.has(brand) ? "text-on-warning-soft" : "text-ink-muted"}`}>{state(brand)}</span>
                  </span>
                  <ChevronRight size={16} aria-hidden />
                </button>
              ))}
            </div>
          </section>
          <select className={field + " lg:hidden"} aria-label="Choose brand" value={selected} onChange={e => setSelected(e.target.value)}>
            {names.map(brand => <option key={brand} value={brand}>{brand} · {state(brand)}</option>)}
          </select>
          <section className="desk-panel min-w-0">
            <header className="flex flex-wrap items-center gap-3 border-b border-line p-5 sm:px-7">
              <Monogram name={selected} />
              <h2 className="mr-auto text-xl font-semibold tracking-tight">{selected}</h2>
              <Link className="flex items-center gap-1 text-[13px] font-medium text-primary hover:underline"
                href={`/console?brand=${encodeURIComponent(selected)}`}>Conversations <ArrowUpRight size={15} aria-hidden /></Link>
            </header>
            <Settings config={config} busy={busy} edit={edit} />
            <Feedback success={action.success} error={action.error} />
            <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-line p-4 sm:px-7">
              {drafts.has(selected) && <button className={secondary} disabled={busy} onClick={discard}><RotateCcw size={15} aria-hidden />Discard</button>}
              <button className={primary + " min-h-10"} disabled={busy || !drafts.has(selected)} onClick={() => save([config])}>
                {busy ? "Saving…" : "Save changes"}
              </button>
            </footer>
          </section>
        </div>
      ) : (
        <section className="desk-panel mx-auto mt-8 flex w-full max-w-lg flex-col items-center gap-4 p-8 text-center sm:p-12">
          <div className="my-5 grid size-20 place-items-center rounded-3xl bg-primary-soft text-primary ring-12 ring-surface-low">
            <Store size={38} strokeWidth={1.7} aria-hidden />
          </div>
          <h2 className="text-xl font-semibold">Set up your first brand</h2>
          <p className="max-w-xs text-[15px] text-ink-muted">Choose how the agent speaks and which delivery changes it can make.</p>
          {addButton}
        </section>
      )}
    </>
  );
}

export default function BrandsPage() {
  const { data, error, refresh } = useResource<BrandDirectory>("/api/ops/brands");
  return (
    <div className="mx-auto grid max-w-[1240px] gap-6 p-4 sm:p-8 xl:py-10">
      {data ? <Editor initial={data} /> : error ? <Feedback error={error} retry={refresh} /> : <Notice>Loading brands…</Notice>}
    </div>
  );
}
