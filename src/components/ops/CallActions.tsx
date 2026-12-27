"use client";

import { Clock, Phone, PhoneCall, Smartphone, X } from "lucide-react";
import { useRef, useState } from "react";
import { send, useAction } from "./api";
import { conversationUrl } from "./data";
import { Feedback, primary, secondary } from "./ui";

type CallProps = {
  id: string;
  refresh: () => void;
  disabled?: boolean;
  demo?: boolean;
  reminded?: boolean;
};

export function CallActions({ id, refresh, disabled, demo, reminded }: CallProps) {
  const action = useAction();
  const [sent, setSent] = useState(false);
  const busy = disabled || !!action.pending;
  function call(kind: "browser" | "twilio") {
    action.run(kind, async () => {
      await send(conversationUrl(id) + "/call", { kind });
      refresh();
      return kind === "browser" ? "Ringing the customer chat. Open the chat to answer." : "Call requested on the verified demo phone.";
    });
  }
  function remind() {
    action.run("remind", async () => {
      const result = await send<{ sent?: boolean }>(conversationUrl(id) + "/remind");
      refresh();
      if (result?.sent === false) throw new Error("No reminder was sent. Check the conversation status.");
      setSent(true);
      return "Reminder sent.";
    });
  }
  return (
    <div className="grid gap-3">
      <p className="text-xs text-ink-muted">
        Browser calls ring in the customer chat. Phone calls go only to the verified demo number.
      </p>
      <div className="flex flex-wrap justify-end gap-2 max-sm:flex-col">
        {demo && (
          <button className={secondary} disabled={busy || reminded || sent} onClick={remind}>
            <Clock size={16} aria-hidden />
            {action.pending === "remind" ? "Sending…" : "Simulate no reply"}
          </button>
        )}
        <button className={primary} disabled={busy} onClick={() => call("browser")}>
          <PhoneCall size={16} aria-hidden />
          {action.pending === "browser" ? "Starting…" : demo ? "Ring the customer" : "Browser call"}
        </button>
        <button className={secondary} disabled={busy} onClick={() => call("twilio")}>
          <Smartphone size={16} aria-hidden />
          {action.pending === "twilio" ? "Calling…" : demo ? "Call my phone" : "Phone call"}
        </button>
      </div>
      <Feedback error={action.error} success={action.success} />
    </div>
  );
}

export function CallDialog(props: CallProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button disabled={props.disabled} className={secondary + " px-3! py-1.5!"}
        onClick={() => { setOpen(true); dialog.current?.showModal(); }}>
        <Phone size={15} aria-hidden /> Call customer
      </button>
      <dialog ref={dialog} aria-labelledby="call-title" onClose={() => setOpen(false)}
        className="m-auto w-[min(90vw,26rem)] rounded-2xl bg-card p-5 text-ink shadow-lg backdrop:bg-call-dark/45">
        <header className="mb-2 flex items-center justify-between">
          <h2 id="call-title" className="text-lg font-semibold">Call customer</h2>
          <button className="grid size-9 place-items-center rounded-lg hover:bg-surface" onClick={() => dialog.current?.close()} aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </header>
        {open && <CallActions {...props} />}
      </dialog>
    </>
  );
}
