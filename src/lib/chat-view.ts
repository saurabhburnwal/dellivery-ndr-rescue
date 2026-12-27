import type { AgentState } from "./agent/types";
import type { NdrEvent } from "./tms/types";

// Customer and operator messages can repeat contact details from the NDR.
export function contactFilter({ name, phone }: NdrEvent["customer"]) {
  const digits = phone.replace(/\D/g, "").slice(-10);
  const parts = name.trim().split(/\s+/);
  const patterns = [];
  if (digits.length === 10) {
    patterns.push("(?:\\+?91[ ()-]*)?" + digits.split("").join("[ ()-]*"));
  }
  if (parts.length > 1) {
    const surname = parts.at(-1)!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    patterns.push(`(?<![\\p{L}\\p{M}])${surname}(?![\\p{L}\\p{M}])`);
  }
  const contact = patterns.length ? new RegExp(patterns.join("|"), "giu") : null;
  return (text: string) => contact ? text.replace(contact, "••••") : text;
}

// Never spread an agent action here. Notes, return reasons and draft markers are private.
export function customerPending({ phase, pending }: AgentState, filter: (text: string) => string) {
  if (!pending) return null;
  const { type } = pending;
  switch (type) {
    case "reattempt": {
      const { date, slot } = pending;
      // In collect_slot a stored date comes with a placeholder time, or vice versa.
      if (phase === "collect_slot") return date ? { type, date } : { type, slot };
      return phase === "confirm_slot" && date && slot ? { type, date, slot } : null;
    }
    case "address":
      if (phase !== "confirm_address") return null;
      return {
        type, line1: filter(pending.line1), landmark: filter(pending.landmark),
        city: filter(pending.city), pincode: pending.pincode,
      };
    case "payment_mode":
      return phase === "confirm_prepaid" ? { type } : null;
    case "rto":
      return phase === "confirm_rto" ? { type } : null;
    default:
      return null;
  }
}
