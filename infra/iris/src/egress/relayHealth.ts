import type { RelayHealth } from "@lathe/iris-contract/status";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { EgressFetchFn } from "./EgressTransportLive.ts";

/** Below this share of free memory the relay is close enough to an OOM kill to act on. */
const NEARLY_FULL_FREE_MEMORY = 0.2;
/** At this share of its request limit, the relay is close to making new requests queue. */
const NEARLY_FULL_REQUESTS = 2 / 3;
const CHECK_TIMEOUT = "5 seconds";

// Every field is optional because a relay deployed before this change answers only `ok`.
const RelayReport = Schema.Struct({
  memoryFreeBytes: Schema.optional(Schema.Int),
  memoryTotalBytes: Schema.optional(Schema.Int),
  requests: Schema.optional(Schema.Int),
  requestLimit: Schema.optional(Schema.Int),
  startedAt: Schema.optional(Schema.Int),
});
export type RelayReport = typeof RelayReport.Type;
const decodeRelayReport = Schema.decodeUnknownEffect(RelayReport);

// oxlint-disable-next-line effecttsgo/global-fetch -- The Durable Object checks the relay with the platform fetch.
const defaultFetch: EgressFetchFn = (input, init) => fetch(input, init);

/** Asks the relay how it is doing. None when it fails, hangs or answers nonsense. */
export const checkRelay = Effect.fn("iris.egress.checkRelay")(
  function* (origin: string, fetcher: EgressFetchFn = defaultFetch) {
    const body = yield* Effect.tryPromise({
      try: async (signal) => {
        const response = await fetcher(`${origin.replace(/\/+$/u, "")}/healthz`, { signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as unknown;
      },
      catch: () => undefined,
    });
    return yield* decodeRelayReport(body);
  },
  Effect.timeout(CHECK_TIMEOUT),
  Effect.option,
);

export interface RelayWatch {
  readonly health?: RelayHealth;
  readonly failingSince?: number;
  readonly startedAt?: number;
}

function reportState(report: RelayReport): "ok" | "nearly_full" {
  const { memoryFreeBytes, memoryTotalBytes, requests, requestLimit } = report;
  const lowMemory =
    memoryFreeBytes !== undefined &&
    memoryTotalBytes !== undefined &&
    memoryFreeBytes < memoryTotalBytes * NEARLY_FULL_FREE_MEMORY;
  const manyRequests =
    requests !== undefined &&
    requestLimit !== undefined &&
    requests >= requestLimit * NEARLY_FULL_REQUESTS;
  return lowMemory || manyRequests ? "nearly_full" : "ok";
}

/** Folds one check into what is known about the relay. One missed check alone changes nothing. */
export function advanceRelayWatch(
  watch: RelayWatch,
  report: Option.Option<RelayReport>,
  nowMs: number,
): { readonly watch: RelayWatch; readonly restarted: boolean } {
  if (Option.isNone(report)) {
    if (watch.failingSince === undefined) {
      return { watch: { ...watch, failingSince: nowMs }, restarted: false };
    }
    const health: RelayHealth = { state: "down", since: watch.failingSince, checkedAt: nowMs };
    return { watch: { ...watch, health }, restarted: false };
  }

  const state = reportState(report.value);
  const { startedAt, ...load } = report.value;
  const health: RelayHealth = {
    ...load,
    state,
    since: watch.health?.state === state ? watch.health.since : nowMs,
    checkedAt: nowMs,
  };
  return {
    watch: { health, ...(startedAt !== undefined ? { startedAt } : {}) },
    restarted:
      startedAt !== undefined && watch.startedAt !== undefined && startedAt !== watch.startedAt,
  };
}
