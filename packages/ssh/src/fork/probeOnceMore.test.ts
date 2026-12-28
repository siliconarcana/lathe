import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as ProbeOnceMore from "./probeOnceMore.ts";

const target = { alias: "devbox", hostname: "devbox", username: null, port: null };

const master = (running: boolean) => ({
  process: { isRunning: Effect.succeed(running) },
});

/** A probe that answers from `results` in turn and records each limit it was given. */
const scripted = (results: ReadonlyArray<boolean>) => {
  const limits: Array<number | undefined> = [];
  const probe = (timeoutMs?: number) =>
    Effect.sync(() => {
      limits.push(timeoutMs);
      return results[limits.length - 1] ?? false;
    });
  return { probe, limits };
};

describe("probeOnceMore", () => {
  it.effect("passes on the first probe without a second", () =>
    Effect.gen(function* () {
      const { probe, limits } = scripted([true]);
      assert.isTrue(yield* ProbeOnceMore.passes(master(true), target, probe));
      assert.deepEqual(limits, [undefined]);
    }),
  );

  it.effect("probes once more, with longer, while the master still runs", () =>
    Effect.gen(function* () {
      const { probe, limits } = scripted([false, true]);
      assert.isTrue(yield* ProbeOnceMore.passes(master(true), target, probe));
      assert.deepEqual(limits, [undefined, ProbeOnceMore.SECOND_PROBE_TIMEOUT_MS]);
    }),
  );

  it.effect("fails when the second probe fails too", () =>
    Effect.gen(function* () {
      const { probe, limits } = scripted([false, false]);
      assert.isFalse(yield* ProbeOnceMore.passes(master(true), target, probe));
      assert.equal(limits.length, 2);
    }),
  );

  it.effect("does not probe again once the master has exited", () =>
    Effect.gen(function* () {
      const { probe, limits } = scripted([false, true]);
      assert.isFalse(yield* ProbeOnceMore.passes(master(false), target, probe));
      assert.deepEqual(limits, [undefined]);
    }),
  );
});
