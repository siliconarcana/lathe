import * as DateTime from "effect/DateTime";
import { EnvironmentId } from "@lathe/contracts/baseSchemas";
import { ProviderDriverKind } from "@lathe/contracts/providerInstance";
import type {
  UsageLimitSourceProxyAccount,
  UsageLimitSourceSnapshot,
} from "@lathe/contracts/providerUsageLimits";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import { describe, expect, it } from "vite-plus/test";

import { deriveGatewayConsole, findGatewayAccount, selectGateway } from "./gatewayConsole.ts";
import { relayChart } from "./gatewayRelay.ts";

const now = Date.parse("2026-12-29T12:00:00Z");
const at = (hours: number) => DateTime.formatIso(DateTime.makeUnsafe(now + hours * 3_600_000));

const account = (id: string, proxy: Partial<UsageLimitSourceProxyAccount> = {}) => ({
  id,
  driver: ProviderDriverKind.make("claudeAgent"),
  usageLimits: {
    checkedAt: at(0),
    windows: [
      {
        id: "five_hour",
        kind: "session" as const,
        label: "Session",
        usedPercent: 20,
        resetsAt: at(2),
      },
    ],
  },
  proxy: { state: "ready" as const, inflight: 0, ...proxy },
});

const gateway = (overrides: Partial<UsageLimitSourceSnapshot> = {}): UsageLimitSourceSnapshot => ({
  id: UsageLimitSourceId.make("iris"),
  kind: "iris",
  label: "Iris",
  checkedAt: at(0),
  accounts: [account("claude-1", { state: "live", inflight: 4 }), account("claude-2")],
  ...overrides,
  proxy: {
    auth: { state: "signedIn" },
    controllable: true,
    runway: { kind: "at", at: at(76) },
    ...overrides.proxy,
  },
});

const actionsOf = (snapshot: UsageLimitSourceSnapshot, id: string) =>
  findGatewayAccount(deriveGatewayConsole(snapshot, now), id)?.controls.map(({ action }) => action);

describe("deriveGatewayConsole", () => {
  it("leads with the runway and what needs the operator", () => {
    const calm = deriveGatewayConsole(gateway(), now);
    expect(calm?.summary).toBe("3d 4h of runway, 2 of 2 accounts serving");
    expect(calm?.notices).toEqual([]);

    const troubled = deriveGatewayConsole(
      gateway({
        accounts: [
          account("claude-1"),
          account("claude-2", {
            state: "reauthentication",
            label: "Work",
            message: "Token revoked.",
          }),
        ],
        proxy: {
          auth: { state: "signedIn" },
          relay: { state: "down", since: at(-0.1), providers: ["anthropic", "openai_codex"] },
        },
      }),
      now,
    );
    expect(troubled?.notices).toEqual([
      {
        key: "relay",
        tone: "crit",
        title: "The relay has not answered for 6m",
        detail: "Claude and Codex requests are failing.",
        account: null,
      },
      {
        key: "claude-2",
        tone: "warn",
        title: "Work is signed out",
        detail: "Token revoked.",
        account: { id: "claude-2", signIn: true },
      },
    ]);
    expect(troubled?.summaryTone).toBe("crit");
  });

  it("offers each account the changes that make sense for it", () => {
    const snapshot = gateway({
      accounts: [
        account("ready"),
        account("pinned", { pinned: true }),
        account("paused", { state: "paused" }),
        account("signed-out", { state: "reauthentication" }),
      ],
    });
    expect(actionsOf(snapshot, "ready")).toEqual(["pin", "pause"]);
    expect(actionsOf(snapshot, "pinned")).toEqual(["unpin", "pause"]);
    expect(actionsOf(snapshot, "paused")).toEqual(["resume"]);
    expect(actionsOf(snapshot, "signed-out")).toEqual([]);
  });

  it("offers no changes through a server that cannot make them", () => {
    const older = gateway({
      proxy: {
        auth: { state: "signedIn" },
        controllable: undefined,
        fallback: [{ name: "openrouter", provider: "openrouter", spendUsd: 4.12, capUsd: 50 }],
      },
    });
    expect(actionsOf(older, "claude-1")).toEqual([]);
    expect(actionsOf(older, "openrouter")).toEqual([]);
  });
});

it("prefers a connected signed-in gateway, keeping actions on the selected source", () => {
  const mac = EnvironmentId.make("mac");
  const incus = EnvironmentId.make("incus");
  const signedOut = gateway({ accounts: [], proxy: { auth: { state: "signedOut" } } });
  const presentation = (
    phase: "connected" | "offline",
    ...usageLimitSources: UsageLimitSourceSnapshot[]
  ) => ({
    connection: { phase },
    serverConfig: { usageLimitSources },
  });
  const other = gateway({ id: UsageLimitSourceId.make("other") });
  const environments = new Map([
    [mac, presentation("offline", gateway())],
    [incus, presentation("connected", signedOut, other)],
  ]);
  const target = { environmentId: incus, sourceId: other.id };
  expect(selectGateway(environments)?.target).toEqual(target);
  expect(
    selectGateway(environments, { selectedEnvironmentIds: new Set([mac]) })?.target.environmentId,
  ).toBe(mac);
  environments.set(mac, presentation("connected", gateway()));
  expect(selectGateway(environments, { target })?.snapshot).toBe(other);
  environments.set(incus, presentation("connected", signedOut));
  expect(selectGateway(environments, { target })).toBeNull();
  expect(selectGateway(new Map([[incus, presentation("connected", signedOut)]]))?.snapshot).toBe(
    signedOut,
  );
});

describe("relayChart", () => {
  const history = {
    range: "1h" as const,
    fromMs: now - 3_600_000,
    toMs: now,
    periodMs: 60_000,
    periods: [
      {
        startsAt: now - 3_600_000,
        checks: 1,
        failedChecks: 0,
        down: false,
        restarts: 0,
        peakMemoryUsed: 0.4,
      },
      {
        startsAt: now - 1_800_000,
        checks: 1,
        failedChecks: 0,
        down: false,
        restarts: 0,
        peakMemoryUsed: 0.8,
      },
      { startsAt: now - 60_000, checks: 2, failedChecks: 2, down: true, restarts: 0 },
    ],
  };

  it("places each period in the range and marks trouble", () => {
    const chart = relayChart(history);
    expect(chart.bars.map(({ left, height, tone }) => ({ left, height, tone }))).toEqual([
      { left: 0, height: 0.4, tone: "ok" },
      { left: 0.5, height: 0.8, tone: "warn" },
      { left: 59 / 60, height: 1, tone: "down" },
    ]);
    expect(chart.ticks.length).toBeGreaterThan(0);
  });

  it("draws nothing for a history with no span", () => {
    expect(relayChart({ ...history, toMs: history.fromMs })).toMatchObject({ ticks: [], bars: [] });
  });
});
