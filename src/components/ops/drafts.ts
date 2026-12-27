import { useState } from "react";

// Keep drafts in this workspace only, above the detail pane keyed by conversation.
export function useReplyDraft(id?: string) {
  const [drafts, setDrafts] = useState(() => new Map<string, string>());
  const text = id ? drafts.get(id) ?? "" : "";
  function change(value: string) {
    if (!id) return;
    setDrafts(previous => {
      // A slow send may finish after the operator has switched away and back.
      if (!value && previous.get(id) !== text) return previous;
      const next = new Map(previous);
      if (value) next.set(id, value);
      else next.delete(id);
      return next;
    });
  }
  return { text, change };
}

export type ReplyDraft = ReturnType<typeof useReplyDraft>;
