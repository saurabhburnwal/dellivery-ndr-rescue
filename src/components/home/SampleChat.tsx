import {
  Check, CheckCheck, CircleAlert, MessageSquareText, PackageX, Pause, Play, Truck,
} from "lucide-react";
import type { Samples } from "./sample";

function Route() {
  return (
    <div className="relative mb-4 grid grid-cols-3 overflow-clip text-center text-xs font-medium text-ink-muted [overflow-clip-margin:8px]">
      <div className="absolute inset-x-1/6 top-5 border-t-2 border-dashed border-primary/30" aria-hidden />
      <div className="relative grid justify-items-center gap-1">
        <span className="grid size-10 place-items-center">
          <Truck className="size-7 rounded-full bg-primary-soft p-1.5 text-primary" aria-hidden />
        </span>
        Dispatched
      </div>
      <div className="relative grid justify-items-center gap-1 text-on-warning-soft">
        <span className="grid size-10 place-items-center">
          <CircleAlert className="size-7 rounded-full bg-warning-soft p-1.5" aria-hidden />
        </span>
        Delivery failed
      </div>
      <div className="relative grid justify-items-center gap-1 text-success">
        <span className="grid size-10 place-items-center">
          <Check className="size-7 rounded-full bg-success-soft p-1.5" aria-hidden />
        </span>
        Rescued
      </div>
      <div className="home-parcel absolute inset-x-1/6 top-0" aria-hidden>
        <svg viewBox="0 0 40 40" className="size-10 -translate-x-1/2 drop-shadow-sm" fill="none">
          <path d="M2 10 20 1l18 9v20l-18 9-18-9Z" fill="var(--color-accent)" />
          <path d="M2 10 20 1l18 9-18 9Z" fill="#ffd37d" />
          <path d="M20 19 38 10v20l-18 9Z" fill="#cf730a" />
          <path d="m8 7 6-3 18 9v8l-6 3v-8Z" fill="#fef3c7" />
          <path d="m6 23 8 4v5l-8-4Z" fill="white" />
        </svg>
      </div>
    </div>
  );
}

type Chat = Samples[number]["conversations"][number];

export function SampleChat({ chat, paused, toggle }: { chat: Chat; paused: boolean; toggle: () => void }) {
  const Control = paused ? Play : Pause;
  return (
    <section className="mx-auto w-full max-w-md" aria-labelledby="sample-heading">
      <Route />
      <div className="home-phone rounded-[2rem] border border-line bg-card p-1.5">
        <div className="flex items-center gap-2.5 px-3 py-1.5">
          <MessageSquareText className="size-8 rounded-xl bg-primary-soft p-1.5 text-primary" aria-hidden />
          <h2 id="sample-heading" className="text-sm font-semibold tracking-tight">Sample conversation</h2>
          <button className="ml-auto grid size-11 place-items-center rounded-full text-ink-muted hover:bg-surface"
            type="button" aria-label={paused ? "Play sample conversation" : "Pause sample conversation"} onClick={toggle}>
            <Control size={17} fill="currentColor" aria-hidden />
          </button>
        </div>
        <ol aria-live="off" className="home-messages flex flex-col justify-evenly gap-2.5 rounded-[1.65rem] bg-surface p-3 sm:p-4"
          lang={chat.language === "hinglish" ? "hi-Latn" : chat.language}>
          {chat.messages.map(({ role, text }, index) => (
            <li key={index} className={`w-fit max-w-[90%] rounded-2xl px-3.5 py-2 text-[13px]/5 ${role === "customer"
              ? "self-end rounded-br-sm bg-primary text-on-primary"
              : "rounded-bl-sm bg-card text-ink shadow-xs"}`}>
              <span className="sr-only" lang="en">{role === "agent" ? "Agent" : "Customer"}. </span>
              {text}
              {role === "customer" && <CheckCheck className="ml-1.5 inline size-3.5 align-middle" aria-hidden />}
            </li>
          ))}
        </ol>
        <div aria-hidden className="mx-auto mt-3 mb-1.5 h-1 w-20 rounded-full bg-line" />
      </div>
    </section>
  );
}

const steps = [
  { icon: PackageX, title: "Create a failed delivery", detail: "Choose a reason and customer language to start a test shipment." },
  { icon: MessageSquareText, title: "Reply as the customer", detail: "Open the chat or scan the QR code. Confirm the details with the agent." },
  { icon: Truck, title: "Check the shipment", detail: "See the confirmed update in the console timeline or take over the chat." },
];

export function Steps({ preview }: { preview: (index: number | null) => void }) {
  return (
    <ol aria-label="How the demo works" className="home-steps grid gap-3 sm:grid-cols-3 sm:gap-4">
      {steps.map(({ icon: Icon, title, detail }, index) => (
        <li key={title} tabIndex={0}
          onMouseEnter={() => preview(index)} onMouseLeave={() => preview(null)}
          onFocus={() => preview(index)} onBlur={() => preview(null)}
          className="relative rounded-2xl border border-line bg-card p-5">
          <div aria-hidden className="home-highlight pointer-events-none absolute -inset-px rounded-2xl border border-primary/50 bg-primary/5 opacity-0" />
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-primary">
            <Icon size={18} aria-hidden /> Step {index + 1}
          </div>
          <h2 className="font-semibold tracking-tight">{title}</h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-muted">{detail}</p>
        </li>
      ))}
    </ol>
  );
}
