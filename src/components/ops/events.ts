import {
  Ban, BellRing, CircleCheck, CircleHelp, CircleX, Hand, Headset, MapPinCheck, MessageCircle,
  PackageOpen, PhoneCall, PhoneOff, RefreshCw, Repeat2, RotateCcw, Send, Sparkles, Undo2,
  type LucideIcon,
} from "lucide-react";
import { label, type ShipmentEvent, type ShipmentHistory } from "./data";

function event(icon: LucideIcon, title: string, detail: string, color = "bg-surface text-ink-muted") {
  return { icon, title, detail, color };
}

const primary = "bg-surface-low text-on-primary-soft";
const amber = "bg-warning-soft text-on-warning-soft";
const red = "bg-danger-soft text-danger";
const green = "bg-success-soft text-success";

export function writeProblem(type: string) {
  return type === "tms_write_failed" || type === "tms_write_unknown";
}

export function shipmentLabel(value: string) {
  switch (value.toUpperCase()) {
    case "NDR": return "Delivery failed";
    case "RTO_CONFIRMED": return "Return to sender confirmed";
    case "REATTEMPT_SCHEDULED": return "Delivery rescheduled";
    case "COD": return "Cash on delivery";
    case "PREPAID_PENDING": return "Online payment pending";
    default: return label(value);
  }
}

export function mergeEvents(events: ShipmentEvent[], timeline: ShipmentHistory["timeline"] = []) {
  const local = events.map(({ id, type, data, createdAt }) => ({
    id, createdAt, tms: false, problem: writeProblem(type), ...describeEvent(type, data),
  }));
  const remote = timeline.map(({ event: name, at, detail }, index) => ({
    id: "tms-" + index, createdAt: at, tms: true, problem: false,
    ...event(PackageOpen, shipmentLabel(name), /^[A-Z]+(_[A-Z]+)+$/.test(detail) ? label(detail) : detail, primary),
  }));
  return [...local, ...remote].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function describeEvent(type: string, data: Record<string, unknown>) {
  const action = label(data.action);
  const channel = label(data.channel ?? data.kind);
  const attempt = data.attempt ? "Attempt #" + data.attempt : "";
  const join = (...parts: string[]) => parts.filter(Boolean).join(" · ");
  switch (type) {
    case "ndr_received":
      return event(PackageOpen, "NDR received", label(data.reasonCode) || "Delivery failed");
    case "message_sent":
      return event(Send, "Message sent", join(label(data.role), channel) || "Outgoing message", primary);
    case "message_received":
      return event(MessageCircle, "Customer replied", channel || "Incoming message", primary);
    case "outcome_extracted":
      return event(Sparkles, "Agent assessment", label(data.outcome ?? data.phase) || "Turn processed", primary);
    case "pincode_checked":
      return event(MapPinCheck, "Pincode checked", data.serviceable == null ? "Result unavailable" :
        data.serviceable ? "Serviceable" : "Not serviceable", primary);
    case "tms_write_attempt":
      return event(RefreshCw, "TMS write attempt", join(action, attempt) || "Sending update", amber);
    case "tms_write_retry":
      return event(RotateCcw, "TMS write retry", join(action, attempt, label(data.previousError)) || "Retrying update", amber);
    case "tms_write_ok": {
      const replay = [data.idempotentReplay, data.idempotent_replay, data["idempotent-replay"], data.replayed, data.replay]
        .some(value => value === true || value === "true");
      return replay
        ? event(Repeat2, "Replay prevented a double booking", action, green)
        : event(CircleCheck, "TMS write OK", action || "Update confirmed", green);
    }
    case "idempotent_replay":
    case "tms_write_replay":
    case "tms_write_idempotent_replay":
      return event(Repeat2, "Replay prevented a double booking", action, green);
    case "tms_write_failed":
      return event(CircleX, "TMS write failed", join(action, label(data.code) || "Update rejected"), red);
    case "tms_write_unknown":
      return event(CircleHelp, "TMS write uncertain", join(action, "Verify before retrying"), red);
    case "reminder_sent":
      return event(BellRing, "Reminder sent", "Follow-up message");
    case "voice_call_started":
      return event(PhoneCall, "Voice call started", channel || "Outgoing call", primary);
    case "voice_call_ended":
      return event(PhoneOff, "Voice call ended", join(channel, label(data.status)) || "Call finished");
    case "handoff":
      if (data.reason === "no_reply") return event(PhoneOff, "No reply", "Follow-up ended");
      return event(Headset, "Handed off", "Operator needed", amber);
    case "takeover_on":
      return event(Hand, "Takeover started", "Bot paused", amber);
    case "takeover_off":
      if (data.closed) return event(CircleCheck, "Chat closed", "Closed by operator");
      return event(Undo2, "Takeover ended", "Manual mode off");
    case "opt_out":
      return event(Ban, "Opted out", "Customer stopped messages");
    default:
      return event(PackageOpen, label(type), action || "Shipment activity");
  }
}
