import type {
  RelayHealth,
  RelayHistory,
  RelayPeriod,
  RelayRange,
} from "@lathe/iris-contract/status";
import { useEffect, useState } from "react";

import type { IrisRpcClient } from "../client/irisClient.ts";
import {
  describeRelayPeriod,
  RELAY_NEARLY_FULL,
  RELAY_RANGES,
  relayHistorySummary,
  relayTicks,
} from "../lib/relay.ts";

/** Past these shares of the width a tick's label would run off the edge. */
const LAST_LABEL_POSITION = 0.96;
const LAST_LABEL_POSITION_ON_PHONES = 0.87;

function barClass(period: RelayPeriod): string {
  if (period.down) return "bg-[var(--destructive)]";
  if ((period.peakMemoryUsed ?? 0) >= RELAY_NEARLY_FULL) return "bg-[var(--warning)]";
  return "bg-[var(--fill)]";
}

export function RelayChart({ history }: { readonly history: RelayHistory }) {
  const [pointedAt, setPointedAt] = useState<number | null>(null);
  const { range, fromMs, toMs, periodMs, periods } = history;
  const percent = (ms: number) => `${(ms / (toMs - fromMs)) * 100}%`;
  const pointed = periods.find((period) => period.startsAt === pointedAt);

  return (
    <>
      <div
        className="relative mt-3 h-[72px] overflow-hidden border-b border-[var(--line)]"
        onPointerLeave={() => setPointedAt(null)}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[var(--fg-faint)]"
          style={{ bottom: `${RELAY_NEARLY_FULL * 100}%` }}
        />
        {periods.map((period) => (
          <div
            key={period.startsAt}
            className={`absolute inset-y-0 flex items-end px-[0.5px] hover:bg-[var(--track)] ${
              period.down ? "bg-[var(--destructive-surface)]" : ""
            }`}
            style={{ left: percent(period.startsAt - fromMs), width: percent(periodMs) }}
            onPointerEnter={() => setPointedAt(period.startsAt)}
          >
            <div
              className={`min-h-[2px] w-full rounded-t-[2px] ${barClass(period)}`}
              style={{ height: `${Math.round((period.peakMemoryUsed ?? 0) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="iris-num relative h-5 overflow-hidden text-[12px] text-[var(--fg-faint)]">
        {relayTicks(history)
          .filter((tick) => tick.position <= LAST_LABEL_POSITION)
          .map((tick) => (
            <span
              key={tick.at}
              className={`absolute top-1 border-l border-[var(--line)] pl-1.5 leading-4 whitespace-nowrap ${
                tick.position > LAST_LABEL_POSITION_ON_PHONES ? "max-md:hidden" : ""
              }`}
              style={{ left: `${tick.position * 100}%` }}
            >
              {tick.label}
            </span>
          ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-6 gap-y-1 text-[12.5px] text-[var(--fg-soft)]">
        <p className="iris-num m-0">
          {pointed ? describeRelayPeriod(pointed, range) : relayHistorySummary(history)}
        </p>
        <span className="flex gap-3.5 md:ml-auto">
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
    </>
  );
}

interface RelayHistoryPanelProps {
  readonly rpc: IrisRpcClient;
  /** Replaced by every check of the relay, which loads the history again. */
  readonly relay: RelayHealth | undefined;
}

export function RelayHistoryPanel({ rpc, relay }: RelayHistoryPanelProps) {
  const [range, setRange] = useState<RelayRange>("7d");
  const [history, setHistory] = useState<RelayHistory | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    rpc
      .getRelayHistory(range)
      .then((loaded) => {
        if (cancelled) return;
        setHistory(loaded);
        setFailed(false);
      })
      .catch(() => {
        if (cancelled) return;
        setHistory(null);
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each new check of the relay adds to the history.
  }, [rpc, range, relay]);

  const measure = RELAY_RANGES.find((view) => view.range === (history?.range ?? range))?.measure;

  return (
    <section aria-label="Relay history">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[var(--line)] pb-1.5">
        <h2 className="m-0 text-[14.5px] font-semibold">Relay</h2>
        <span className="text-[12.5px] text-[var(--fg-soft)]">{measure}</span>
        <span className="iris-seg max-md:w-full md:ml-auto" role="group" aria-label="Time range">
          {RELAY_RANGES.map((view) => (
            <button
              key={view.range}
              type="button"
              className="iris-seg-btn max-md:flex-1 max-md:px-0!"
              data-active={range === view.range}
              aria-pressed={range === view.range}
              onClick={() => setRange(view.range)}
            >
              {view.label}
            </button>
          ))}
        </span>
      </div>

      {history ? (
        <RelayChart history={history} />
      ) : (
        <p className="m-0 mt-3 h-[118px] text-[12.5px] text-[var(--fg-soft)]">
          {failed ? "Could not load the relay history. Reload the page to try again." : ""}
        </p>
      )}
    </section>
  );
}
