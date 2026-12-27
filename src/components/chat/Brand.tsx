import { ArrowLeft, BadgeCheck, Phone } from "lucide-react";
import type { Lang } from "@/lib/agent/types";
import { ThemeToggle } from "../ThemeToggle";
import { LanguagePicker } from "./LanguagePicker";
import { labels } from "./labels";
import { maskedId } from "./model";

export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 8.5 12 4.5 20 8.5V16l-8 4-8-4z M4 8.5l8 4 8-4 M12 12.5V20"
        stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <circle cx="18.5" cy="6" r="3" className="fill-accent" />
    </svg>
  );
}

export function BrandTitle({ lang }: { lang: Lang }) {
  return (
    <h1 className="flex items-center gap-1 text-lg leading-6 font-semibold tracking-[-.2px]">
      Dellivery Assist
      <BadgeCheck className="size-4 shrink-0 text-accent" strokeWidth={2.6} aria-hidden />
      <span className="sr-only">{labels[lang].verified}</span>
    </h1>
  );
}

export function ParcelPattern() {
  return (
    <svg className="pointer-events-none absolute inset-0 size-full text-primary opacity-[.05]" aria-hidden="true">
      <defs>
        <pattern id="parcels" width="112" height="112" patternUnits="userSpaceOnUse">
          <g stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" fill="none">
            <path d="M18 22 32 15 46 22V38L32 45 18 38Z M18 22 32 29 46 22 M32 29V45" />
            <path d="M68 78 80 72 92 78V91L80 97 68 91Z M68 78 80 84 92 78 M80 84V97" />
            <path d="M54 28C68 28 72 48 88 48 M16 82C30 82 34 66 50 66" strokeDasharray="4 4" strokeLinecap="round" />
            <circle cx="14" cy="82" r="3" />
            <circle cx="92" cy="48" r="4" className="stroke-accent" />
          </g>
          <circle cx="92" cy="48" r="1.5" className="fill-accent" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#parcels)" />
    </svg>
  );
}

type HeaderProps = {
  lang: Lang;
  changeLanguage: (lang: Lang) => void;
  awb: string;
  amount: string;
  call?: () => void;
  back?: () => void;
};

export function ChatHeader({ lang, awb, amount, changeLanguage, call, back }: HeaderProps) {
  const t = labels[lang];
  return (
    <header className="relative z-10 shrink-0 bg-header text-on-primary shadow-xs">
      <div className="flex items-center gap-2 px-4 py-2.5">
        {back ? (
          <button type="button" aria-label={t.back} onClick={back} className="-ml-3 grid place-items-center rounded-full hover:bg-white/15">
            <ArrowLeft size={21} />
          </button>
        ) : (
          <div className="grid size-10 shrink-0 place-items-center rounded-full border border-white/30 bg-white/15">
            <BrandMark />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <BrandTitle lang={lang} />
          <p className="text-xs font-medium text-primary-soft tabular-nums">
            {t.parcel} #{maskedId(awb)} · COD {amount}
          </p>
        </div>
        <ThemeToggle className="grid size-11 place-items-center rounded-full hover:bg-white/15" />
        {call && <button type="button" aria-label={t.call} onClick={call}
          className="grid size-11 place-items-center rounded-full bg-white/15 hover:bg-white/25">
          <Phone size={19} />
        </button>}
      </div>
      {!back && (
        <div className="border-b border-line bg-card px-2">
          <LanguagePicker lang={lang} onSelect={changeLanguage} />
        </div>
      )}
    </header>
  );
}
