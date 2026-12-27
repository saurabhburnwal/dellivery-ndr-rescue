import { ChevronDown, Languages } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { Lang } from "@/lib/agent/types";
import { languageCodes } from "../languages";
import { labels, languages, locales } from "./labels";

export function LanguagePicker({ lang, onSelect }: { lang: Lang; onSelect: (lang: Lang) => void }) {
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!picker.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (open && event.key === "Escape") {
      event.preventDefault();
      close();
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const down = event.key === "ArrowDown";
    if (!open) setOpen(true);
    const target = event.target as HTMLElement;
    requestAnimationFrame(() => {
      const choices = picker.current?.querySelectorAll<HTMLButtonElement>("[role=group] button");
      if (!choices?.length) return;
      const index = Array.from(choices).findIndex(button => button === target);
      const next = down ? index + 1 : index < 0 ? choices.length - 1 : index - 1;
      choices[(next + choices.length) % choices.length].focus();
    });
  }

  return (
    <div ref={picker} onKeyDown={navigate} className="relative w-fit text-[13px] font-medium text-ink">
      <button ref={trigger} type="button" aria-expanded={open} aria-controls={open ? listId : undefined}
        onClick={() => setOpen(!open)} className="group flex items-center gap-2 rounded-xl px-2 text-ink-muted focus-visible:-outline-offset-4!">
        <Languages size={16} aria-hidden />
        {labels[lang].language}
        <span className="flex items-center gap-1 rounded-full bg-surface-low px-2.5 py-1 font-semibold text-primary group-hover:bg-primary-soft">
          {languages[lang]}
          <ChevronDown size={14} aria-hidden className="group-aria-expanded:rotate-180" />
        </span>
      </button>
      {open && (
        <div id={listId} role="group" aria-label={labels[lang].language}
          className="absolute top-full right-2 max-h-[60dvh] w-28 overflow-y-auto overscroll-contain rounded-xl border border-line bg-card p-1 shadow-lg dark:shadow-black/50">
          {languageCodes.filter(code => code !== lang).map(code => (
            <button key={code} type="button" lang={locales[code]} onClick={() => { onSelect(code); close(); }}
              className="block w-full rounded-lg px-3 text-left text-sm hover:bg-surface-low focus-visible:bg-surface-low">
              {languages[code]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
