import { type ShipmentEvent, time } from "./data";
import { describeEvent, writeProblem } from "./events";
import { Notice } from "./ui";

export function Timeline({ events }: { events: ShipmentEvent[] }) {
  return (
    <aside aria-label="Shipment timeline" className="border-t border-line p-5">
      <header className="mb-5 flex items-center justify-between gap-1">
        <h2 className="font-semibold">Shipment timeline</h2>
        <span className="text-xs font-medium text-ink-muted">{events.length} {events.length === 1 ? "event" : "events"}</span>
      </header>
      {!events.length && <Notice>No events yet.</Notice>}
      <ol className="grid gap-5">
        {events.map(({ id, type, data, createdAt }) => {
          const { icon: Icon, title, detail, color } = describeEvent(type, data);
          const problem = writeProblem(type);
          return (
            <li key={id} className={`relative flex gap-3 text-[13px] before:absolute before:top-8 before:bottom-[-20px] before:left-4 before:w-px before:bg-line last:before:hidden ${problem ? "rounded-lg border border-danger bg-danger-soft p-2 text-on-danger-soft" : ""}`}>
              <span className={`grid size-8 shrink-0 place-items-center rounded-full ${color}`}>
                <Icon size={16} aria-hidden />
              </span>
              <div>
                <h3 className={problem ? "font-bold text-danger" : "font-medium"}>{title}</h3>
                <p className={`mt-0.5 text-xs leading-relaxed tabular-nums ${problem ? "" : "text-ink-muted"}`}>
                  <time dateTime={createdAt} title={new Date(createdAt).toLocaleString()}>{time(createdAt)} IST</time>
                  {detail && " · " + detail}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
