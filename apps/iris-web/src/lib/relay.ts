import type {
  GatewaySnapshot,
  ProviderId,
  RelayHistory,
  RelayPeriod,
  RelayRange,
} from "@lathe/iris-contract/status";

import { type BarTone, formatCountdown, PROVIDER_ORDER, providerLabel } from "./format.ts";

/** Where the relay counts as nearly full. The gateway warns at the same point. */
export const RELAY_NEARLY_FULL = 0.8;

function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1_048_576)} MB`;
}

function relayedProviders(snapshot: GatewaySnapshot): ReadonlyArray<ProviderId> {
  return PROVIDER_ORDER.filter(
    (provider) => snapshot.egressPolicy.providers[provider] === "fly-relay",
  );
}

export interface RelayDescription {
  readonly label: string;
  readonly detail?: string;
  readonly tone: BarTone;
}

export function describeRelay(snapshot: GatewaySnapshot): RelayDescription {
  const { relay } = snapshot;
  if (relayedProviders(snapshot).length === 0) return { label: "Not in use", tone: "normal" };
  if (!relay) return { label: "Not checked yet", tone: "normal" };
  if (relay.state === "down") {
    return {
      label: "Down",
      detail: `for ${formatCountdown(relay.checkedAt, relay.since)}`,
      tone: "crit",
    };
  }
  return {
    label: relay.state === "ok" ? "OK" : "Nearly full",
    ...(relay.memoryFreeBytes !== undefined
      ? { detail: `${megabytes(relay.memoryFreeBytes)} free` }
      : {}),
    tone: relay.state === "ok" ? "normal" : "warn",
  };
}

export interface RelayNotice {
  readonly tone: "warn" | "crit";
  readonly title: string;
  readonly detail: string;
}

/** What to tell the reader when the relay needs them, and null while it does not. */
export function relayNotice(snapshot: GatewaySnapshot): RelayNotice | null {
  const { relay } = snapshot;
  const affected = relayedProviders(snapshot).filter((provider) =>
    snapshot.accounts.some((account) => account.provider === provider),
  );
  if (!relay || relay.state === "ok" || affected.length === 0) return null;

  const names = new Intl.ListFormat("en-US").format(affected.map(providerLabel));
  const claudeCanGoDirect = affected.includes("anthropic");

  if (relay.state === "down") {
    return {
      tone: "crit",
      title: `The relay has not answered for ${formatCountdown(relay.checkedAt, relay.since)}.`,
      detail: `${names} requests are failing.${
        claudeCanGoDirect ? " Claude can go direct until it is back." : ""
      }`,
    };
  }

  const memory =
    relay.memoryFreeBytes !== undefined && relay.memoryTotalBytes !== undefined
      ? `${megabytes(relay.memoryFreeBytes)} of ${megabytes(relay.memoryTotalBytes)} memory is free, with `
      : "";
  return {
    tone: "warn",
    title: "The relay is nearly full.",
    detail: `${memory}${relay.requests ?? 0} of ${relay.requestLimit ?? "-"} requests in progress. If it fills up, ${names} requests fail.${
      claudeCanGoDirect ? " Claude can go direct in the meantime." : ""
    }`,
  };
}

interface RangeView {
  readonly range: RelayRange;
  readonly label: string;
  readonly measure: string;
  readonly tickEvery: { readonly minutes: number } | { readonly days: number };
}

export const RELAY_RANGES: ReadonlyArray<RangeView> = [
  {
    range: "5m",
    label: "5 min",
    measure: "Memory use at each check",
    tickEvery: { minutes: 1 },
  },
  {
    range: "30m",
    label: "30 min",
    measure: "Highest memory use each minute",
    tickEvery: { minutes: 5 },
  },
  {
    range: "1h",
    label: "1 hour",
    measure: "Highest memory use each minute",
    tickEvery: { minutes: 10 },
  },
  {
    range: "1d",
    label: "1 day",
    measure: "Highest memory use every 15 minutes",
    tickEvery: { minutes: 240 },
  },
  {
    range: "7d",
    label: "1 week",
    measure: "Highest memory use each hour",
    tickEvery: { days: 1 },
  },
  {
    range: "30d",
    label: "30 days",
    measure: "Highest memory use every 6 hours",
    tickEvery: { days: 5 },
  },
];

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

function clockLabel(date: Date): string {
  return `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}

function dayLabel(date: Date, range: RelayRange): string {
  return range === "30d"
    ? date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : `${date.toLocaleDateString("en-US", { weekday: "short" })} ${date.getDate()}`;
}

/** A moment in the range, and the preposition it takes in a sentence. */
function momentLabel(timestampMs: number, range: RelayRange) {
  const date = new Date(timestampMs);
  if (range === "5m") {
    return { preposition: "at", label: `${clockLabel(date)}:${twoDigits(date.getSeconds())}` };
  }
  if (range === "30m" || range === "1h") return { preposition: "at", label: clockLabel(date) };
  return { preposition: "on", label: `${dayLabel(date, range)} at ${clockLabel(date)}` };
}

function atOnce(requests: number): string {
  return `${requests} ${requests === 1 ? "request" : "requests"} at once`;
}

function missedChecks(period: RelayPeriod): string | null {
  if (period.failedChecks === 0) return null;
  if (period.checks === 1) return "no answer";
  return `${period.failedChecks} of ${period.checks} checks missed`;
}

export function describeRelayPeriod(period: RelayPeriod, range: RelayRange): string {
  const facts = [
    period.peakMemoryUsed !== undefined
      ? `${period.checks > 1 ? "up to " : ""}${Math.round(period.peakMemoryUsed * 100)}% of memory used`
      : null,
    period.peakRequests !== undefined ? atOnce(period.peakRequests) : null,
    missedChecks(period),
    period.restarts > 0
      ? `restarted ${period.restarts === 1 ? "once" : `${period.restarts} times`}`
      : null,
  ].filter((fact) => fact !== null);
  return `${momentLabel(period.startsAt, range).label}: ${facts.join(", ")}`;
}

export interface RelayTick {
  readonly at: number;
  readonly label: string;
  /** From 0 at the start of the range to 1 at its end. */
  readonly position: number;
}

/** Round local times across the range. Date arithmetic keeps them round when clocks change. */
export function relayTicks({ range, fromMs, toMs }: RelayHistory): ReadonlyArray<RelayTick> {
  const every = RELAY_RANGES.find((view) => view.range === range)!.tickEvery;
  const first = new Date(fromMs);
  const today = new Date(toMs - 1).toDateString();
  const tickAt = (index: number) =>
    "days" in every
      ? new Date(first.getFullYear(), first.getMonth(), first.getDate() + index * every.days)
      : new Date(first.getFullYear(), first.getMonth(), first.getDate(), 0, index * every.minutes);

  const ticks: Array<RelayTick> = [];
  for (let index = 0; ; index += 1) {
    const date = tickAt(index);
    const at = date.getTime();
    if (at >= toMs) return ticks;
    if (at < fromMs) continue;
    const label =
      "minutes" in every
        ? clockLabel(date)
        : range === "7d" && date.toDateString() === today
          ? "Today"
          : dayLabel(date, range);
    ticks.push({ at, label, position: (at - fromMs) / (toMs - fromMs) });
  }
}

export function relayHistorySummary({ range, periods }: RelayHistory): string {
  if (periods.length === 0) return "No checks in this time.";
  const when = (period: RelayPeriod) => {
    const { preposition, label } = momentLabel(period.startsAt, range);
    return `${preposition} ${label}`;
  };
  const highest = periods
    .filter((period) => period.peakMemoryUsed !== undefined)
    .toSorted((a, b) => (b.peakMemoryUsed ?? 0) - (a.peakMemoryUsed ?? 0))[0];
  const lastOutage = periods.findLast((period) => period.down);

  return [
    highest?.peakMemoryUsed !== undefined
      ? `The highest was ${Math.round(highest.peakMemoryUsed * 100)}% ${when(highest)}${
          highest.peakRequests !== undefined ? `, with ${atOnce(highest.peakRequests)}` : ""
        }.`
      : null,
    lastOutage ? `It last stopped answering ${when(lastOutage)}.` : null,
  ]
    .filter((sentence) => sentence !== null)
    .join(" ");
}
