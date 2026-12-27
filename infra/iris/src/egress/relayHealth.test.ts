import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import { advanceRelayWatch, checkRelay, type RelayReport, type RelayWatch } from "./relayHealth.ts";

const MB = 1_048_576;
const T0 = 1_798_000_000_000;
const report = (over: Partial<RelayReport> = {}): Option.Option<RelayReport> =>
  Option.some({
    memoryFreeBytes: 690 * MB,
    memoryTotalBytes: 980 * MB,
    requests: 8,
    requestLimit: 60,
    startedAt: T0,
    ...over,
  });
const follow = (reports: ReadonlyArray<Option.Option<RelayReport>>) =>
  reports.reduce<RelayWatch>(
    (watch, next, index) => advanceRelayWatch(watch, next, T0 + index * 30_000).watch,
    {},
  );

describe("relay health", () => {
  it("warns before the relay is full, on memory or on requests", () => {
    expect(follow([report()]).health?.state).toBe("ok");
    expect(follow([report({ memoryFreeBytes: 150 * MB })]).health?.state).toBe("nearly_full");
    expect(follow([report({ requests: 40 })]).health?.state).toBe("nearly_full");
  });

  it("calls the relay down on the second missed check, dated from the first", () => {
    const missed = Option.none<RelayReport>();
    expect(follow([report(), missed]).health?.state).toBe("ok");
    expect(follow([report(), missed, missed, missed]).health).toEqual({
      state: "down",
      since: T0 + 30_000,
      checkedAt: T0 + 90_000,
    });
    expect(follow([report(), missed, missed, report()]).health?.since).toBe(T0 + 90_000);
  });

  it("notices a restart even when checks failed in between", () => {
    const before = follow([report(), Option.none(), Option.none()]);
    expect(advanceRelayWatch(before, report({ startedAt: T0 + 1 }), T0 + 90_000).restarted).toBe(
      true,
    );
    expect(advanceRelayWatch(before, report(), T0 + 90_000).restarted).toBe(false);
    expect(advanceRelayWatch({}, report(), T0).restarted).toBe(false);
  });

  it("accepts a relay from before it reported its load", () => {
    expect(follow([Option.some({})]).health).toEqual({ state: "ok", since: T0, checkedAt: T0 });
  });

  it.effect("reads the relay's report, and gives up on one that hangs or fails", () =>
    Effect.gen(function* () {
      const urls: Array<string> = [];
      const read = yield* checkRelay("https://relay.test/", async (input) => {
        urls.push(String(input));
        return new Response('{"ok":true,"requests":3}');
      });
      expect(urls).toEqual(["https://relay.test/healthz"]);
      expect(read).toEqual(Option.some({ requests: 3 }));

      const failed = yield* checkRelay("https://relay.test", async () => {
        return new Response("", { status: 503 });
      });
      expect(Option.isNone(failed)).toBe(true);

      const hanging = yield* checkRelay(
        "https://relay.test",
        () => new Promise<Response>(() => undefined),
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust("5 seconds");
      expect(Option.isNone(yield* Fiber.join(hanging))).toBe(true);
    }),
  );
});
