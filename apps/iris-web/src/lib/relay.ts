import type { GatewaySnapshot, ProviderId, RelayHour } from "@lathe/iris-contract/status";

import { type BarTone, formatCountdown, PROVIDER_ORDER, providerLabel } from "./format.ts";

const HOUR_MS = 3_600_000;
const HISTORY_DAYS = 7;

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

/** One missed check can be a blip. The gateway also waits for a second before it says down. */
export function hadOutage(hour: RelayHour): boolean {
  return hour.failedChecks >= 2;
}

function dayLabel(timestampMs: number): string {
  const date = new Date(timestampMs);
  return `${date.toLocaleDateString("en-US", { weekday: "short" })} ${date.getDate()}`;
}

function hourLabel(timestampMs: number): string {
  const date = new Date(timestampMs);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${dayLabel(timestampMs)} at ${hh}:${mm}`;
}

function atOnce(requests: number): string {
  return `${requests} ${requests === 1 ? "request" : "requests"} at once`;
}

export function describeRelayHour(hour: RelayHour): string {
  const facts = [
    hour.peakMemoryUsed !== undefined
      ? `up to ${Math.round(hour.peakMemoryUsed * 100)}% of memory used`
      : null,
    hour.peakRequests !== undefined ? atOnce(hour.peakRequests) : null,
    hour.failedChecks > 0 ? `${hour.failedChecks} of ${hour.checks} checks missed` : null,
    hour.restarts > 0
      ? `restarted ${hour.restarts === 1 ? "once" : `${hour.restarts} times`}`
      : null,
  ].filter((fact) => fact !== null);
  return `${hourLabel(hour.startsAt)}: ${facts.join(", ")}`;
}

export interface RelayDay {
  readonly startsAt: number;
  readonly label: string;
  readonly slots: ReadonlyArray<{ readonly startsAt: number; readonly hour?: RelayHour }>;
}

/** The last seven local days, each with a slot per hour. A day has 23 or 25 when clocks change. */
export function relayDays(
  relayHours: ReadonlyArray<RelayHour>,
  nowMs: number,
): ReadonlyArray<RelayDay> {
  const now = new Date(nowMs);
  const midnight = (daysAgo: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime();

  return Array.from({ length: HISTORY_DAYS }, (_, index) => {
    const daysAgo = HISTORY_DAYS - 1 - index;
    const startsAt = midnight(daysAgo);
    const slotCount = Math.round((midnight(daysAgo - 1) - startsAt) / HOUR_MS);
    const slots = Array.from({ length: slotCount }, (_slot, slotIndex) => {
      const slotStartsAt = startsAt + slotIndex * HOUR_MS;
      const hour = relayHours.find(
        (h) => h.startsAt >= slotStartsAt && h.startsAt < slotStartsAt + HOUR_MS,
      );
      return { startsAt: slotStartsAt, ...(hour ? { hour } : {}) };
    });
    return { startsAt, label: daysAgo === 0 ? "Today" : dayLabel(startsAt), slots };
  });
}

export function relayHistorySummary(relayHours: ReadonlyArray<RelayHour>): string {
  if (relayHours.length === 0) return "No checks yet. The first one arrives within a minute.";
  const highest = relayHours
    .filter((hour) => hour.peakMemoryUsed !== undefined)
    .toSorted((a, b) => (b.peakMemoryUsed ?? 0) - (a.peakMemoryUsed ?? 0))[0];
  const lastOutage = relayHours.findLast(hadOutage);

  return [
    highest?.peakMemoryUsed !== undefined
      ? `The highest was ${Math.round(highest.peakMemoryUsed * 100)}% on ${hourLabel(highest.startsAt)}${
          highest.peakRequests !== undefined ? `, with ${atOnce(highest.peakRequests)}` : ""
        }.`
      : null,
    lastOutage ? `It last stopped answering on ${hourLabel(lastOutage.startsAt)}.` : null,
  ]
    .filter((sentence) => sentence !== null)
    .join(" ");
}
