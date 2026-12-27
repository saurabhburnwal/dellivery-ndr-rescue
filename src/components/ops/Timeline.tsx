import type { useResource } from "./api";
import { label, maskContact, type ShipmentEvent, type ShipmentHistory, time } from "./data";
import { mergeEvents, shipmentLabel } from "./events";
import { Notice } from "./ui";

function ShipmentSummary({ data, phone }: { data: ShipmentHistory; phone: string }) {
  const { status, nextAttempt, paymentMode } = data.shipment;
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-xs [&_dt]:text-ink-muted">
      <dt>Status</dt><dd>{shipmentLabel(status)}</dd>
      <dt>Next attempt</dt>
      <dd>{nextAttempt ? `${nextAttempt.date} · ${label(nextAttempt.slot)}` : "Not scheduled"}</dd>
      <dt>Payment</dt><dd>{shipmentLabel(paymentMode)}</dd>
      <dt>Attempt</dt><dd>{data.attemptNo}</dd>
      <dt>Courier remark</dt><dd dir="auto">{data.courierRemark ? maskContact(data.courierRemark, phone) : "None"}</dd>
    </dl>
  );
}

export function Timeline({ events, shipment, phone }: {
  events: ShipmentEvent[]; shipment: ReturnType<typeof useResource<ShipmentHistory>>; phone: string;
}) {
  const { data, error, refresh } = shipment;
  const merged = mergeEvents(events, data?.timeline);
  return (
    <aside aria-label="Shipment timeline" className="border-t border-line p-5">
      <section className="mb-5 rounded-xl bg-surface p-3 [&_button]:min-h-11 [&_button]:min-w-11">
        <h2 className="font-semibold">Shipment (from the TMS)</h2>
        {error && <p role="status" className="flex items-center justify-between gap-2 py-2 text-[13px] text-ink-muted">
          The TMS is busy. We’ll try again shortly.
          <button type="button" onClick={refresh} className="font-semibold text-primary underline">Try now</button>
        </p>}
        {!data && !error && <Notice>Loading shipment…</Notice>}
        {data && <ShipmentSummary data={data} phone={phone} />}
      </section>
      <header className="mb-5 flex items-center justify-between gap-1">
        <h2 className="font-semibold">Shipment timeline</h2>
        <span className="text-xs font-medium text-ink-muted">{merged.length} {merged.length === 1 ? "event" : "events"}</span>
      </header>
      {!merged.length && <Notice>No events yet.</Notice>}
      <ol className="grid gap-5">
        {merged.map(({ id, createdAt, tms, problem, icon: Icon, title, detail, color }) => (
          <li key={id} className={`relative flex gap-3 text-[13px] before:absolute before:top-8 before:bottom-[-20px] before:left-4 before:w-px before:bg-line last:before:hidden ${problem ? "rounded-lg border border-danger bg-danger-soft p-2 text-on-danger-soft" : ""}`}>
            <span className={`grid size-8 shrink-0 place-items-center rounded-full ${color}`}>
              <Icon size={16} aria-hidden />
            </span>
            <div className="min-w-0">
              <h3 className={problem ? "font-bold text-danger" : "font-medium"}>
                {tms && <span className="mr-1 rounded bg-surface-low px-1.5 py-0.5 text-xs text-on-primary-soft">TMS</span>}{title}
              </h3>
              <p className={`mt-0.5 text-xs leading-relaxed tabular-nums ${problem ? "" : "text-ink-muted"}`}>
                <time dateTime={createdAt} title={new Date(createdAt).toLocaleString()}>{time(createdAt)} IST</time>
                {detail && " · " + maskContact(detail, phone)}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </aside>
  );
}
