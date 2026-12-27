"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import type { BrandConfig } from "@/lib/agent/types";
import { send, useAction, useResource } from "@/components/ops/api";
import { languageCodes, languages, shortLang } from "@/components/ops/data";
import { Feedback, field, Notice, PageHeader, primary, secondary, SwitchTrack } from "@/components/ops/ui";

const actions = {
  reattempt: "Reattempt", address: "Address", payment_mode: "Prepaid", rto: "RTO",
};
const actionKeys = Object.keys(actions) as (keyof typeof actions)[];
const cell = "flex items-center justify-between gap-2 xl:table-cell xl:px-3 xl:py-3";
const heading = "px-3 py-3 font-medium";

function toggle<T>(values: T[], value: T) {
  return values.includes(value) ? values.filter(v => v !== value) : [...values, value];
}

function BrandRow({ config, edit, save, busy, dirty }: {
  config: BrandConfig; edit: (config: BrandConfig) => void; save: () => void; busy: boolean; dirty: boolean;
}) {
  const { brand, tone, allowedActions, languages: enabled } = config;
  return (
    <tr className="grid gap-2 border-line p-4 hover:bg-surface/50 sm:grid-cols-2 sm:gap-x-6 xl:table-row">
      <th scope="row" className={cell + " font-semibold sm:col-span-2"}>{brand}</th>
      <td className={cell + " sm:col-span-2"}>
        <span className="xl:hidden">Tone</span>
        <select aria-label={`Tone for ${brand}`} value={tone} disabled={busy}
          onChange={e => edit({ ...config, tone: e.target.value as BrandConfig["tone"] })}
          className="rounded-lg border border-line bg-card px-2 py-1 text-[13px]/[18px]">
          <option value="friendly">Friendly</option>
          <option value="formal">Formal</option>
        </select>
      </td>
      {actionKeys.map(key => (
        <td key={key} className={cell + " text-center"}>
          <span className="xl:hidden">{actions[key]}</span>
          <button role="switch" aria-label={`${actions[key]} for ${brand}`} disabled={busy}
            aria-checked={allowedActions.includes(key)} className="inline-grid place-items-center rounded-full align-middle"
            onClick={() => edit({ ...config, allowedActions: toggle(allowedActions, key) })}>
            <SwitchTrack checked={allowedActions.includes(key)} />
          </button>
        </td>
      ))}
      <td className={cell + " flex-wrap sm:col-span-2"}>
        <span className="xl:hidden">Languages</span>
        <div className="flex flex-wrap gap-1">
          {languageCodes.map(lang => (
            <button key={lang} aria-label={`${shortLang(lang)} for ${brand}`} title={languages[lang]}
              disabled={busy} aria-pressed={enabled.includes(lang)}
              onClick={() => edit({ ...config, languages: toggle(enabled, lang) })}
              className="rounded-full bg-surface px-2 py-1 text-xs/[14px] font-semibold text-ink-muted hover:bg-line aria-pressed:bg-primary-soft aria-pressed:text-on-primary-soft">
              {shortLang(lang)}
            </button>
          ))}
        </div>
      </td>
      <td className={cell + " justify-end text-right sm:col-span-2"}>
        <button disabled={busy || !dirty} aria-label={`Save ${brand}`} onClick={save}
          className="rounded-lg border border-line bg-card px-3 py-1 text-xs font-medium text-primary enabled:hover:bg-surface-low disabled:text-ink-muted">
          Save
        </button>
      </td>
    </tr>
  );
}

function Editor({ initial }: { initial: BrandConfig[] }) {
  const [rows, setRows] = useState(initial);
  const [dirty, setDirty] = useState<string[]>([]);
  const [name, setName] = useState("");
  const action = useAction();
  const busy = !!action.pending;
  function edit(row: BrandConfig) {
    action.clear();
    setRows(rows.map(r => r.brand === row.brand ? row : r));
    if (!dirty.includes(row.brand)) setDirty([...dirty, row.brand]);
  }
  function add() {
    const brand = name.trim();
    if (!brand || rows.some(row => row.brand === brand)) return;
    action.clear();
    setRows([...rows, { brand, tone: "friendly", languages: languageCodes, allowedActions: [...actionKeys, "opt_out"] }]);
    setDirty([...dirty, brand]);
    setName("");
  }
  function save(names: string[]) {
    action.run("save", async () => {
      for (const { brand, tone, allowedActions, languages } of rows) {
        if (!names.includes(brand)) continue;
        await send("/api/ops/brands", { brand, tone, allowedActions, languages }, "PUT");
        setDirty(previous => previous.filter(value => value !== brand));
      }
      return names.length === 1 ? `${names[0]} saved.` : "Brand changes saved.";
    });
  }
  const duplicate = rows.some(row => row.brand === name.trim());

  return (
    <>
      <PageHeader title="Brand Settings" description="Configure agent tone, allowed rescue actions and languages for each brand.">
        <button className={primary} disabled={busy || !dirty.length} onClick={() => save(dirty)}>
          {busy ? "Saving…" : "Save changes"}
        </button>
      </PageHeader>
      <div className="grid gap-4 p-4 sm:p-8">
        <Feedback success={action.success} error={action.error && `${action.error} Unsaved rows are still editable.`} />
        <div className="rounded-xl border border-line bg-card">
          {rows.length ? (
            <table className="block w-full text-left xl:table">
              <caption className="sr-only">Brand settings</caption>
              <thead className="hidden border-b border-line bg-surface-low text-xs text-ink-muted xl:table-header-group">
                <tr>
                  <th scope="col" className={heading + " rounded-tl-xl"}>Brand</th>
                  <th scope="col" className={heading}>Tone</th>
                  {actionKeys.map(key => <th key={key} scope="col" className={heading + " text-center"}>{actions[key]}</th>)}
                  <th scope="col" className={heading}>Languages</th>
                  <th scope="col" className={heading + " rounded-tr-xl text-right"}>Save</th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-line xl:table-row-group">
                {rows.map(row => (
                  <BrandRow key={row.brand} config={row} edit={edit} busy={busy}
                    dirty={dirty.includes(row.brand)} save={() => save([row.brand])} />
                ))}
              </tbody>
            </table>
          ) : <Notice>No brand settings yet. Add a brand to configure its agent.</Notice>}
        </div>
        <form onSubmit={e => { e.preventDefault(); add(); }} className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-0 gap-1 text-xs font-medium">Brand name
            <input className={field} disabled={busy} value={name} onChange={e => setName(e.target.value)} />
          </label>
          <button disabled={busy || !name.trim() || duplicate} className={secondary} type="submit">
            <Plus size={16} aria-hidden /> Add brand
          </button>
          {duplicate && <p role="status" className="text-xs text-ink-muted">Already in the table.</p>}
        </form>
      </div>
    </>
  );
}

export default function BrandsPage() {
  const { data, error, refresh } = useResource<{ brands: BrandConfig[] }>("/api/ops/brands");
  if (data) return <Editor initial={data.brands} />;
  return (
    <>
      <PageHeader title="Brand Settings" description="Manage rescue settings by brand." />
      {error ? <Feedback error={error} retry={refresh} /> : <Notice>Loading brands…</Notice>}
    </>
  );
}
