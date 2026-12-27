import { describe, expect, it } from "@effect/vitest";
import type { GatewaySnapshot, RelayHealth, RelayHour } from "@lathe/iris-contract/status";

import { describeRelay, relayDays, relayHistorySummary, relayNotice } from "./relay.ts";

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

const hour = (startsAt: number, over: Partial<RelayHour> = {}): RelayHour => ({
  startsAt,
  checks: 120,
  failedChecks: 0,
  restarts: 0,
  peakMemoryUsed: 0.4,
  peakRequests: 8,
  ...over,
});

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

describe("relayDays", () => {
  it("lays seven local days out hour by hour, leaving unchecked hours empty", () => {
    const morning = new Date(2026, 11, 22, 6, 0, 0).getTime();
    const days = relayDays([hour(morning, { peakMemoryUsed: 0.97 }), hour(NOON)], NOON);

    expect(days.map((day) => day.label)).toEqual([
      "Fri 18",
      "Sat 19",
      "Sun 20",
      "Mon 21",
      "Tue 22",
      "Wed 23",
      "Today",
    ]);
    expect(days.every((day) => day.slots.length === 24)).toBe(true);
    expect(days[4]?.slots[6]?.hour?.peakMemoryUsed).toBe(0.97);
    expect(days[4]?.slots[7]?.hour).toBeUndefined();
    expect(days[6]?.slots[12]?.hour?.startsAt).toBe(NOON);
  });
});

describe("relayHistorySummary", () => {
  it("names the highest hour, and the last time the relay stopped answering", () => {
    const peak = hour(NOON - 48 * HOUR, { peakMemoryUsed: 0.97, peakRequests: 21 });
    expect(relayHistorySummary([peak, hour(NOON)])).toBe(
      "The highest was 97% on Tue 22 at 12:00, with 21 requests at once.",
    );
    expect(relayHistorySummary([peak, hour(NOON, { failedChecks: 6 })])).toBe(
      "The highest was 97% on Tue 22 at 12:00, with 21 requests at once. It last stopped answering on Thu 24 at 12:00.",
    );
  });

  it("does not count one missed check as an outage", () => {
    expect(relayHistorySummary([hour(NOON, { failedChecks: 1 })])).not.toContain("stopped");
  });

  it("says so when there are no checks yet", () => {
    expect(relayHistorySummary([])).toBe("No checks yet. The first one arrives within a minute.");
  });
});
