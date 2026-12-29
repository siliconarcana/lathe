/**
 * Fork-only contracts for watching and steering an Iris gateway: its relay to the providers, and
 * the operator's pause and pin on a pooled account. The gateway owns both; Lathe relays them.
 */
import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { UsageLimitSourceId } from "./usageLimitSourceId.ts";

/**
 * The relay some providers' requests leave the gateway through, from its latest check. Load is a
 * whole percent and the check's own time is left out, because every change reaches every client.
 */
export const UsageLimitSourceRelay = Schema.Struct({
  state: Schema.Literals(["ok", "nearly_full", "down"]),
  /** When the relay entered `state`. */
  since: IsoDateTime,
  /** Absent while the relay is down. */
  memoryUsedPercent: Schema.optional(Schema.Number),
  /** The gateway's ids of the providers whose pooled accounts go through it, e.g. `anthropic`. */
  providers: Schema.Array(TrimmedNonEmptyString),
});
export type UsageLimitSourceRelay = typeof UsageLimitSourceRelay.Type;

export const UsageLimitSourceRelayRange = Schema.Literals(["5m", "30m", "1h", "1d", "7d", "30d"]);
export type UsageLimitSourceRelayRange = typeof UsageLimitSourceRelayRange.Type;

export const UsageLimitSourceRelayHistoryInput = Schema.Struct({
  sourceId: UsageLimitSourceId,
  range: UsageLimitSourceRelayRange,
});
export type UsageLimitSourceRelayHistoryInput = typeof UsageLimitSourceRelayHistoryInput.Type;

/** The relay checks in one period. `peakMemoryUsed` is a share of the total, from 0 to 1. */
export const UsageLimitSourceRelayPeriod = Schema.Struct({
  startsAt: Schema.Int,
  checks: Schema.Int,
  failedChecks: Schema.Int,
  /** Two checks in a row failed. One missed check on its own is not an outage. */
  down: Schema.Boolean,
  restarts: Schema.Int,
  peakMemoryUsed: Schema.optional(Schema.Number),
  peakRequests: Schema.optional(Schema.Int),
});
export type UsageLimitSourceRelayPeriod = typeof UsageLimitSourceRelayPeriod.Type;

/** Oldest period first, times in epoch milliseconds. Periods without a check are left out. */
export const UsageLimitSourceRelayHistory = Schema.Struct({
  range: UsageLimitSourceRelayRange,
  fromMs: Schema.Int,
  toMs: Schema.Int,
  periodMs: Schema.Int,
  periods: Schema.Array(UsageLimitSourceRelayPeriod),
});
export type UsageLimitSourceRelayHistory = typeof UsageLimitSourceRelayHistory.Type;

/**
 * `pause` takes an account out of the pool until `resume`. The gateway holds one pin: `pin`
 * replaces it, and `unpin` clears it only while `account` still holds it.
 */
export const UsageLimitSourceAccountControlInput = Schema.Struct({
  sourceId: UsageLimitSourceId,
  account: TrimmedNonEmptyString,
  action: Schema.Literals(["pause", "resume", "pin", "unpin"]),
});
export type UsageLimitSourceAccountControlInput = typeof UsageLimitSourceAccountControlInput.Type;
