import { describe, expect, it } from "@effect/vitest";
import type {
  GatewaySnapshot,
  RelayHealth,
  RelayHistory,
  RelayPeriod,
  RelayRange,
} from "@lathe/iris-contract/status";

import {
  describeRelay,
  describeRelayPeriod,
  relayHistorySummary,
  relayNotice,
  relayTicks,
} from "./relay.ts";

const MB = 1_048_576;
const HOUR = 3_600_000;
const NOON = new Date(2026, 11, 24, 12, 0, 0).getTime();

const load = {
  memoryFreeBytes: 690 * MB,
  memoryTotalBytes: 961 * MB,
  requests: 8,
  requestLimit: 60,
};
const relay = (over: Partial<RelayHealth> = {}): RelayHealth => ({
  state: "ok",
  since: NOON - 4 * 60_000,
  checkedAt: NOON,
  ...load,
  ...over,
});
const down: RelayHealth = { state: "down", since: NOON - 4 * 60_000, checkedAt: NOON };

const account = (provider: "anthropic" | "openai_codex") => ({
  id: provider,
  name: provider,
  provider,
  type: "oauth" as const,
  priority: 1,
  state: "ready" as const,
  disabled: false,
  pinned: false,
  inflight: 0,
  windows: [],
  health: { state: "ok" as const },
});

const snapshot = (over: Partial<GatewaySnapshot> = {}): GatewaySnapshot => ({
  version: 2,
  capturedAt: NOON,
  inflightTotal: 0,
  accounts: [account("anthropic"), account("openai_codex")],
  routes: [],
  egressPolicy: {
    providers: {
      anthropic: "fly-relay",
      openai_codex: "fly-relay",
      openai_api: "direct",
      openrouter: "direct",
      antigravity: "fly-relay",
    },
    updatedAt: NOON,
  },
  activeLogins: [],
  connectedEnvironments: [],
  ...over,
});

const period = (startsAt: number, over: Partial<RelayPeriod> = {}): RelayPeriod => ({
  startsAt,
  checks: 120,
  failedChecks: 0,
  restarts: 0,
  down: false,
  peakMemoryUsed: 0.4,
  peakRequests: 8,
  ...over,
});

const LENGTH: Record<RelayRange, number> = {
  "5m": HOUR / 12,
  "30m": HOUR / 2,
  "1h": HOUR,
  "1d": 24 * HOUR,
  "7d": 7 * 24 * HOUR,
  "30d": 30 * 24 * HOUR,
};
const history = (
  range: RelayRange,
  toMs: number,
  periods: ReadonlyArray<RelayPeriod> = [],
): RelayHistory => ({ range, fromMs: toMs - LENGTH[range], toMs, periodMs: 60_000, periods });

describe("describeRelay", () => {
  it("puts each state in words with the figure that matters", () => {
    expect(describeRelay(snapshot({ relay: relay() }))).toEqual({
      label: "OK",
      detail: "690 MB free",
      tone: "normal",
    });
    expect(
      describeRelay(
        snapshot({ relay: relay({ state: "nearly_full", memoryFreeBytes: 142 * MB }) }),
      ),
    ).toEqual({ label: "Nearly full", detail: "142 MB free", tone: "warn" });
    expect(describeRelay(snapshot({ relay: down }))).toEqual({
      label: "Down",
      detail: "for 4m",
      tone: "crit",
    });
  });

  it("says when there is nothing to report", () => {
    expect(describeRelay(snapshot()).label).toBe("Not checked yet");
    const direct = snapshot();
    expect(
      describeRelay({
        ...direct,
        egressPolicy: {
          ...direct.egressPolicy,
          providers: {
            anthropic: "direct",
            openai_codex: "direct",
            openai_api: "direct",
            openrouter: "direct",
            antigravity: "direct",
          },
        },
      }).label,
    ).toBe("Not in use");
  });
});

describe("relayNotice", () => {
  it("stays quiet while the relay is fine or unchecked", () => {
    expect(relayNotice(snapshot())).toBeNull();
    expect(relayNotice(snapshot({ relay: relay() }))).toBeNull();
  });

  it("warns before the relay is full, with how close it is and who is affected", () => {
    const notice = relayNotice(
      snapshot({
        relay: relay({ state: "nearly_full", memoryFreeBytes: 142 * MB, requests: 46 }),
      }),
    );
    expect(notice).toEqual({
      tone: "warn",
      title: "The relay is nearly full.",
      detail:
        "142 MB of 961 MB memory is free, with 46 of 60 requests in progress. If it fills up, Claude and Codex requests fail. Claude can go direct in the meantime.",
    });
  });

  it("does not suggest sending Claude direct when Claude already goes direct", () => {
    const base = snapshot({ relay: down });
    const notice = relayNotice({
      ...base,
      egressPolicy: {
        ...base.egressPolicy,
        providers: { ...base.egressPolicy.providers, anthropic: "direct" },
      },
    });
    expect(notice).toEqual({
      tone: "crit",
      title: "The relay has not answered for 4m.",
      detail: "Codex requests are failing.",
    });
  });
});

describe("relayTicks", () => {
  const labels = (range: RelayRange, toMs: number) =>
    relayTicks(history(range, toMs)).map((tick) => tick.label);

  it("marks round local times, closer together the shorter the range", () => {
    const now = NOON + 7 * 60_000 + 20_000;
    expect(labels("5m", now)).toEqual(["12:03", "12:04", "12:05", "12:06", "12:07"]);
    expect(labels("30m", now)).toEqual(["11:40", "11:45", "11:50", "11:55", "12:00", "12:05"]);
    expect(labels("1h", now)).toEqual(["11:10", "11:20", "11:30", "11:40", "11:50", "12:00"]);
    expect(labels("1d", now)).toEqual(["16:00", "20:00", "00:00", "04:00", "08:00", "12:00"]);
    expect(labels("7d", now)).toEqual([
      "Fri 18",
      "Sat 19",
      "Sun 20",
      "Mon 21",
      "Tue 22",
      "Wed 23",
      "Today",
    ]);
    expect(labels("30d", now)).toEqual(["Nov 29", "Dec 4", "Dec 9", "Dec 14", "Dec 19", "Dec 24"]);
  });

  it("puts each mark at its time, as a share of the range", () => {
    const [first] = relayTicks(history("1h", NOON + 30 * 60_000));
    expect(first).toEqual({ at: NOON - 30 * 60_000, label: "11:30", position: 0 });
  });
});

describe("describeRelayPeriod", () => {
  it("gives the time as closely as the range needs", () => {
    const busy = period(NOON, { peakMemoryUsed: 0.97, peakRequests: 21, restarts: 1 });
    const facts = "up to 97% of memory used, 21 requests at once, restarted once";
    expect(describeRelayPeriod(busy, "1h")).toBe(`12:00: ${facts}`);
    expect(describeRelayPeriod(busy, "7d")).toBe(`Thu 24 at 12:00: ${facts}`);
    expect(describeRelayPeriod(busy, "30d")).toBe(`Dec 24 at 12:00: ${facts}`);
  });

  it("describes a single check as itself, not as a peak", () => {
    const at = NOON + 30_000;
    expect(describeRelayPeriod(period(at, { checks: 1 }), "5m")).toBe(
      "12:00:30: 40% of memory used, 8 requests at once",
    );
    const missed: RelayPeriod = {
      startsAt: at,
      checks: 1,
      failedChecks: 1,
      restarts: 0,
      down: true,
    };
    expect(describeRelayPeriod(missed, "5m")).toBe("12:00:30: no answer");
  });
});

describe("relayHistorySummary", () => {
  const peak = period(NOON - 48 * HOUR, { peakMemoryUsed: 0.97, peakRequests: 21 });

  it("names the highest moment, and the last time the relay stopped answering", () => {
    expect(relayHistorySummary(history("7d", NOON, [peak, period(NOON)]))).toBe(
      "The highest was 97% on Tue 22 at 12:00, with 21 requests at once.",
    );
    const outage = period(NOON, { failedChecks: 6, down: true });
    expect(relayHistorySummary(history("7d", NOON, [peak, outage]))).toBe(
      "The highest was 97% on Tue 22 at 12:00, with 21 requests at once. It last stopped answering on Thu 24 at 12:00.",
    );
    expect(relayHistorySummary(history("30m", NOON, [period(NOON)]))).toBe(
      "The highest was 40% at 12:00, with 8 requests at once.",
    );
  });

  it("does not count one missed check as an outage", () => {
    const blip = period(NOON, { failedChecks: 1 });
    expect(relayHistorySummary(history("1d", NOON, [blip]))).not.toContain("stopped");
  });

  it("says so when the relay was not checked in the range", () => {
    expect(relayHistorySummary(history("5m", NOON))).toBe("No checks in this time.");
  });
});
