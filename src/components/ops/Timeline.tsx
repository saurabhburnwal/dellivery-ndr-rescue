import { type ShipmentEvent, time } from "./data";
import { describeEvent, writeProblem } from "./events";
import { Notice } from "./ui";

export function Timeline({ events }: { events: ShipmentEvent[] }) {
  return (
    <aside aria-label="Shipment timeline" tabIndex={0} className="h-full overflow-y-auto bg-card p-4 xl:border-l xl:border-line">
      <header className="mb-3 flex items-center justify-between gap-1">
        <h2 className="font-semibold">Shipment timeline</h2>
        <span className="text-xs font-medium text-ink-muted">{events.length} {events.length === 1 ? "event" : "events"}</span>
      </header>
      {!events.length && <Notice>No events yet.</Notice>}
      <ol className="grid gap-3">
        {events.map(({ id, type, data, createdAt }) => {
          const { icon: Icon, title, detail, color } = describeEvent(type, data);
          const problem = writeProblem(type);
          return (
            <li key={id} className={`flex gap-2 text-xs ${problem ? "rounded-lg border border-danger bg-danger-soft p-2 text-on-danger-soft" : ""}`}>
              <span className={`grid size-6 shrink-0 place-items-center rounded-full ${color}`}>
                <Icon size={14} aria-hidden />
              </span>
              <div>
                <h3 className={problem ? "font-bold text-danger" : "font-medium"}>{title}</h3>
                <p className={`font-mono ${problem ? "" : "text-ink-muted"}`}>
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
