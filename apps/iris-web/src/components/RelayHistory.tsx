import type { RelayHour } from "@lathe/iris-contract/status";
import { useState } from "react";

import {
  describeRelayHour,
  hadOutage,
  RELAY_NEARLY_FULL,
  relayDays,
  relayHistorySummary,
} from "../lib/relay.ts";

interface RelayHistoryProps {
  readonly relayHours: ReadonlyArray<RelayHour>;
  readonly nowMs: number;
}

function barClass(hour: RelayHour): string {
  if (hadOutage(hour)) return "bg-[var(--destructive)]";
  if ((hour.peakMemoryUsed ?? 0) >= RELAY_NEARLY_FULL) return "bg-[var(--warning)]";
  return "bg-[var(--fill)]";
}

/** Peak relay memory for each hour of the last seven days. Phones show the last three. */
export function RelayHistory({ relayHours, nowMs }: RelayHistoryProps) {
  const [pointedHour, setPointedHour] = useState<RelayHour | null>(null);
  const days = relayDays(relayHours, nowMs);

  return (
    <section aria-label="Relay history">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-[var(--line)] pb-1.5">
        <h2 className="m-0 text-[14.5px] font-semibold">Relay</h2>
        <span className="text-[12.5px] text-[var(--fg-soft)]">Highest memory use each hour</span>
        <span className="flex gap-3.5 text-[12.5px] text-[var(--fg-soft)] md:ml-auto">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[2px] bg-[var(--warning)]" />
            Nearly full, from {RELAY_NEARLY_FULL * 100}%
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[2px] bg-[var(--destructive)]" />
            Not answering
          </span>
        </span>
      </div>

      <div className="relative mt-3" onPointerLeave={() => setPointedHour(null)}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[72px] border-b border-[var(--line)]"
        >
          <div
            className="absolute inset-x-0 border-t border-dashed border-[var(--fg-faint)]"
            style={{ bottom: `${RELAY_NEARLY_FULL * 100}%` }}
          />
        </div>
        <div className="flex">
          {days.map((day, dayIndex) => (
            <div
              key={day.startsAt}
              className={`min-w-0 flex-1 ${dayIndex < days.length - 3 ? "hidden md:block" : ""}`}
            >
              <div className="flex h-[72px]">
                {day.slots.map(({ startsAt, hour }) => (
                  <div
                    key={startsAt}
                    className={`flex h-full min-w-0 flex-1 items-end px-[0.5px] ${
                      hour && hadOutage(hour) ? "bg-[var(--destructive-surface)]" : ""
                    } ${hour ? "hover:bg-[var(--track)]" : ""}`}
                    onPointerEnter={() => setPointedHour(hour ?? null)}
                  >
                    {hour ? (
                      <div
                        className={`min-h-[2px] w-full rounded-t-[2px] ${barClass(hour)}`}
                        style={{ height: `${Math.round((hour.peakMemoryUsed ?? 0) * 100)}%` }}
                      />
                    ) : null}
                  </div>
                ))}
              </div>
              <div className="mt-1 border-l border-[var(--line)] pl-1.5 text-[12px] text-[var(--fg-faint)]">
                {day.label}
              </div>
            </div>
          ))}
        </div>
      </div>

      <p className="iris-num m-0 mt-1.5 text-[12.5px] text-[var(--fg-soft)]">
        {pointedHour ? describeRelayHour(pointedHour) : relayHistorySummary(relayHours)}
      </p>
    </section>
  );
}
