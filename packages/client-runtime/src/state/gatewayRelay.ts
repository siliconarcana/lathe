// oxlint-disable effecttsgo/global-date -- chart times are read on the device's own clock and calendar.
/**
 * An Iris gateway's relay as the clients draw it: one line of health, a warning while it needs the
 * reader, and its load chart. Lathe's counterpart of iris-web's `lib/relay.ts`, over the figures
 * the Lathe server publishes.
 */
import type {
  UsageLimitSourceRelay,
  UsageLimitSourceRelayHistory,
  UsageLimitSourceRelayPeriod,
  UsageLimitSourceRelayRange,
} from "@lathe/contracts/forkUsageGateway";
import { formatDuration } from "@lathe/shared/usageLimitsCopy";

import { formatConjunctionList } from "../listFormat.ts";

export type RelayTone = "ok" | "warn" | "crit";

/** Where the relay counts as nearly full, as a share. The gateway warns at the same point. */
export const RELAY_NEARLY_FULL = 0.8;

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: "Claude",
  openai_codex: "Codex",
  openai_api: "OpenAI API",
  antigravity: "Antigravity",
  openrouter: "OpenRouter",
};

/** The name of a provider by its id on the gateway. */
export const gatewayProviderLabel = (provider: string) => PROVIDER_LABELS[provider] ?? provider;

export interface RelayHealthView {
  readonly label: string;
  readonly detail: string | null;
  readonly tone: RelayTone;
}

const lasted = (since: string, now: number) => formatDuration(now - Date.parse(since));

/** `null` while no pooled account goes through the relay. */
export function relayHealthView(
  relay: UsageLimitSourceRelay | undefined,
  now: number,
): RelayHealthView | null {
  if (!relay) return null;
  if (relay.state === "down") {
    return { label: "Down", detail: lasted(relay.since, now), tone: "crit" };
  }
  const detail = relay.memoryUsedPercent === undefined ? null : `${relay.memoryUsedPercent}% full`;
  return relay.state === "ok"
    ? { label: "OK", detail, tone: "ok" }
    : { label: "Nearly full", detail, tone: "warn" };
}

export interface RelayNotice {
  readonly tone: "warn" | "crit";
  readonly title: string;
  readonly detail: string;
}

/** What to tell the reader when the relay needs them, and `null` while it does not. */
export function relayNotice(
  relay: UsageLimitSourceRelay | undefined,
  now: number,
): RelayNotice | null {
  if (!relay || relay.state === "ok") return null;
  const names = formatConjunctionList(relay.providers.map(gatewayProviderLabel), "en-US");
  if (relay.state === "down") {
    return {
      tone: "crit",
      title: `The relay has not answered for ${lasted(relay.since, now)}`,
      detail: `${names} requests are failing.`,
    };
  }
  const load =
    relay.memoryUsedPercent === undefined
      ? ""
      : `${relay.memoryUsedPercent}% of memory is in use. `;
  return {
    tone: "warn",
    title: "The relay is nearly full",
    detail: `${load}If it fills up, ${names} requests fail.`,
  };
}

interface RangeView {
  readonly range: UsageLimitSourceRelayRange;
  readonly name: string;
  readonly measure: string;
  readonly tickEvery: { readonly minutes: number } | { readonly days: number };
}

export const RELAY_RANGES: ReadonlyArray<RangeView> = [
  {
    range: "5m",
    name: "Past 5 minutes",
    measure: "Memory use at each check",
    tickEvery: { minutes: 1 },
  },
  {
    range: "30m",
    name: "Past 30 minutes",
    measure: "Highest memory use each minute",
    tickEvery: { minutes: 10 },
  },
  {
    range: "1h",
    name: "Past hour",
    measure: "Highest memory use each minute",
    tickEvery: { minutes: 15 },
  },
  {
    range: "1d",
    name: "Past day",
    measure: "Highest memory use every 15 minutes",
    tickEvery: { minutes: 360 },
  },
  {
    range: "7d",
    name: "Past week",
    measure: "Highest memory use each hour",
    tickEvery: { days: 2 },
  },
  {
    range: "30d",
    name: "Past 30 days",
    measure: "Highest memory use every 6 hours",
    tickEvery: { days: 7 },
  },
];

const rangeView = (range: UsageLimitSourceRelayRange) =>
  RELAY_RANGES.find((view) => view.range === range) ?? RELAY_RANGES[0]!;

const twoDigits = (value: number) => String(value).padStart(2, "0");
const clockLabel = (date: Date) => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
const dayLabel = (date: Date, range: UsageLimitSourceRelayRange) =>
  range === "30d"
    ? date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : date.toLocaleDateString("en-US", { weekday: "short" });

function moment(timestampMs: number, range: UsageLimitSourceRelayRange): string {
  const date = new Date(timestampMs);
  if (range === "5m") return `at ${clockLabel(date)}:${twoDigits(date.getSeconds())}`;
  if (range === "30m" || range === "1h") return `at ${clockLabel(date)}`;
  return `on ${dayLabel(date, range)} at ${clockLabel(date)}`;
}

export interface RelayBar {
  readonly startsAt: number;
  /** Shares of the chart's width and height, from 0 to 1. */
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly tone: "ok" | "warn" | "down";
}

export interface RelayTick {
  readonly at: number;
  readonly label: string;
  /** From 0 at the start of the range to 1 at its end. */
  readonly position: number;
}

export interface RelayChartView {
  readonly measure: string;
  readonly bars: ReadonlyArray<RelayBar>;
  readonly ticks: ReadonlyArray<RelayTick>;
  /** What the chart shows, in words. */
  readonly summary: string;
}

/** A label starting past this would run off the chart's right edge on a phone. */
const LAST_TICK_POSITION = 0.88;

/** Round local times across the range. Date arithmetic keeps them round when clocks change. */
function relayTicks({ range, fromMs, toMs }: UsageLimitSourceRelayHistory): RelayTick[] {
  const every = rangeView(range).tickEvery;
  const first = new Date(fromMs);
  const [year, month, day] = [first.getFullYear(), first.getMonth(), first.getDate()];
  const tickAt = (index: number) =>
    "days" in every
      ? new Date(year, month, day + index * every.days)
      : new Date(year, month, day, 0, index * every.minutes);
  const ticks: RelayTick[] = [];
  for (let index = 0; ; index += 1) {
    const date = tickAt(index);
    const at = date.getTime();
    const position = (at - fromMs) / (toMs - fromMs);
    // Written to also stop on NaN, which a history with no span would give.
    if (!(position <= LAST_TICK_POSITION)) return ticks;
    if (at < fromMs) continue;
    ticks.push({
      at,
      label: "minutes" in every ? clockLabel(date) : dayLabel(date, range),
      position,
    });
  }
}

const atOnce = (requests: number) =>
  `${requests} ${requests === 1 ? "request" : "requests"} at once`;

function relaySummary({ range, periods }: UsageLimitSourceRelayHistory): string {
  if (periods.length === 0) return "No checks in this time.";
  let highest: UsageLimitSourceRelayPeriod | undefined;
  let lastOutage: UsageLimitSourceRelayPeriod | undefined;
  for (const period of periods) {
    if (period.down) lastOutage = period;
    if ((period.peakMemoryUsed ?? -1) > (highest?.peakMemoryUsed ?? -1)) highest = period;
  }
  const sentences: string[] = [];
  if (highest?.peakMemoryUsed !== undefined) {
    const load = highest.peakRequests === undefined ? "" : `, with ${atOnce(highest.peakRequests)}`;
    sentences.push(
      `The highest was ${Math.round(highest.peakMemoryUsed * 100)}% ${moment(highest.startsAt, range)}${load}.`,
    );
  }
  if (lastOutage) {
    sentences.push(`It last stopped answering ${moment(lastOutage.startsAt, range)}.`);
  }
  return sentences.join(" ");
}

/** The history as bars on a unit square. A period without an answer fills its slot. */
export function relayChart(history: UsageLimitSourceRelayHistory): RelayChartView {
  const span = history.toMs - history.fromMs;
  const measure = rangeView(history.range).measure;
  if (span <= 0 || history.periodMs <= 0) {
    return { measure, bars: [], ticks: [], summary: "No checks in this time." };
  }
  return {
    measure,
    bars: history.periods.map((period) => {
      const used = Math.min(1, Math.max(0, period.peakMemoryUsed ?? 0));
      return {
        startsAt: period.startsAt,
        left: (period.startsAt - history.fromMs) / span,
        width: history.periodMs / span,
        height: period.down ? 1 : used,
        tone: period.down ? "down" : used >= RELAY_NEARLY_FULL ? "warn" : "ok",
      };
    }),
    ticks: relayTicks(history),
    summary: relaySummary(history),
  };
}
