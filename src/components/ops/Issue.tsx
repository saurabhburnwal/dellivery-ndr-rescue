import { CalendarClock, MapPinOff, PackageX, PhoneMissed, Wallet } from "lucide-react";
import type { ReasonCode } from "@/lib/agent/types";
import { reasons } from "./data";

const issues = {
  CUSTOMER_NOT_REACHABLE: { Icon: PhoneMissed, tint: "bg-warning-soft text-on-warning-soft" },
  ADDRESS_ISSUE: { Icon: MapPinOff, tint: "bg-primary-soft text-on-primary-soft" },
  FUTURE_DELIVERY_REQUESTED: { Icon: CalendarClock, tint: "bg-success-soft text-success" },
  CUSTOMER_REFUSED: { Icon: PackageX, tint: "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300" },
  COD_NOT_READY: { Icon: Wallet, tint: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300" },
};

export const issueCodes = Object.keys(issues) as ReasonCode[];

export function IssueIcon({ code, small }: { code: ReasonCode; small?: boolean }) {
  const { Icon, tint } = issues[code];
  return (
    <span title={reasons[code]} className={`grid shrink-0 place-items-center ${tint} ${small ? "size-8 rounded-lg" : "size-10 rounded-xl"}`}>
      <Icon size={small ? 16 : 19} aria-hidden />
    </span>
  );
}
