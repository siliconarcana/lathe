import { backgroundPolicyTestLayer } from "../../testkit/PullRequestFixtures.ts";
import { makeMemorySecretStore } from "../fork/roadmap/RoadmapLink.testkit.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { describe, expect, it } from "@effect/vitest";
import {
  AuthSessionId,
  EnvironmentId,
  RpcClientId,
  TrimmedNonEmptyString,
} from "@lathe/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@lathe/contracts/providerInstance";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshot,
} from "@lathe/contracts/providerUsageLimits";
import { SecretProviderId } from "@lathe/contracts/secretReference";
import {
  ServerConfigStreamEvent,
  applyUsageLimitSourceCheckStamps,
  usageLimitSourceCheckStamps,
  type ServerProvider,
} from "@lathe/contracts/server";
import {
  DEFAULT_SERVER_SETTINGS,
  SecretProviderKind,
  type ServerSettings as ServerSettingsValue,
} from "@lathe/contracts/settings";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import * as SecretResolver from "@lathe/secret-provider-core/server/SecretResolver";
import { collectLimitAccounts } from "@lathe/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";

import { defaultIrisSettings } from "@lathe/iris-contract/settings";
import type { AccountStatus, GatewaySnapshot } from "@lathe/iris-contract/status";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as HostPowerMonitor from "../background/HostPowerMonitor.ts";
import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import { IrisSocket, type IrisSocketHandlers } from "./irisApi.ts";
import * as UsageLimitSources from "./UsageLimitSources.ts";

const encodeConfigEvent = Schema.encodeSync(ServerConfigStreamEvent);
const noSecrets = Layer.succeed(SecretResolver.SecretResolver, {
  label: (provider) => Effect.succeed(provider),
  read: (references) => Effect.succeed(references.map(() => undefined)),
  invalidate: () => Effect.void,
});
const layerBackgroundPolicy = BackgroundPolicy.layer.pipe(
  Layer.provide(Layer.effect(HostPowerMonitor.HostPowerMonitor, HostPowerMonitor.make())),
);

const layerUsageTestEnv = (
  overrides: Parameters<typeof ServerSettings.layerTest>[0],
  httpClient: HttpClient.HttpClient,
  secretResolver: Layer.Layer<SecretResolver.SecretResolver> = noSecrets,
) =>
  Layer.mergeAll(
    layerBackgroundPolicy,
    Layer.sync(ServerSecretStore.ServerSecretStore, () => makeMemorySecretStore().store),
    secretResolver,
    Layer.succeed(HttpClient.HttpClient, httpClient),
    NodeCrypto.layer,
  ).pipe(Layer.provideMerge(ServerSettings.layerTest(overrides)));

const countHttpQuotaReadsAfterProfileSwitch = (
  from: "performance" | "battery-saver",
  to: "performance" | "battery-saver",
) => {
  let requests = 0;
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      requests += 1;
      return HttpClientResponse.fromWeb(
        request,
        Response.json({
          version: 1,
          accounts: [
            {
              id: "account",
              label: "External plan",
              windows: [{ id: "monthly", kind: "monthly", label: "Monthly", usedPercent: 35 }],
            },
          ],
        }),
      );
    }),
  );
  return Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const backgroundPolicy = yield* BackgroundPolicy.BackgroundPolicy;
    yield* backgroundPolicy.reportClientActivity(
      AuthSessionId.make("session-1"),
      RpcClientId.make(1),
      {
        clientId: "test-client",
        clientKind: "web",
        visible: true,
        focused: true,
        recentlyInteracted: true,
        scopes: [{ type: "provider-status" }],
        ttlMs: 120_000,
        observedAt: yield* DateTime.now,
      },
    );
    const updates = yield* Queue.unbounded<ServerSettingsValue>();
    const seen = yield* Queue.unbounded<void>();
    const select = (profile: "performance" | "battery-saver") =>
      settings.updateSettings({ backgroundActivity: { profile, schemaVersion: 1, overrides: {} } });
    yield* select(from);
    const sources = yield* UsageLimitSources.make.pipe(
      Effect.provideService(
        ServerSettings.ServerSettingsService,
        ServerSettings.ServerSettingsService.of({
          ...settings,
          subscribeChanges: Effect.succeed(
            Stream.fromQueue(updates).pipe(Stream.tap(() => Queue.offer(seen, undefined))),
          ),
        }),
      ),
    );
    yield* sources.streamChanges.pipe(
      Stream.filter((rows) => rows.length > 0),
      Stream.runHead,
    );
    yield* TestClock.adjust("10 seconds");
    yield* Queue.offer(updates, yield* select(to));
    yield* Queue.take(seen);
    yield* TestClock.adjust("65 seconds");
    return requests;
  }).pipe(
    Effect.provide(
      layerUsageTestEnv(
        {
          usageLimitSources: {
            [UsageLimitSourceId.make("quota")]: {
              kind: "http",
              url: "https://quota.test/v1",
              managementKey: "test-token",
              enabled: true,
            },
          },
        },
        client,
      ),
    ),
  );
};

it.effect.each([
  {
    name: "moves to the shorter interval when the profile speeds up",
    // Battery Saver (15 min) to Performance (1 min) at 10s: the next read lands by 75s.
    from: "battery-saver" as const,
    to: "performance" as const,
    expected: 2,
  },
  {
    name: "drops the old shorter timer when the profile slows down",
    // Performance to Battery Saver at 10s: the old one-minute timer must not read at 60s.
    from: "performance" as const,
    to: "battery-saver" as const,
    expected: 1,
  },
])("an HTTP quota refresh $name", ({ from, to, expected }) =>
  Effect.gen(function* () {
    expect(yield* countHttpQuotaReadsAfterProfileSwitch(from, to)).toBe(expected);
  }),
);

const sourceId = UsageLimitSourceId.make("iris");
const kimi = { kind: "model", from: "kimi-k3", to: "moonshotai/kimi-k3", provider: "openrouter" };

/** The least of a gateway snapshot that decodes, with the gateway's routes. */
const status: GatewaySnapshot = {
  version: 2,
  capturedAt: 0,
  inflightTotal: 0,
  accounts: [],
  routes: [
    {
      kind: "model",
      fromModel: "kimi-k3",
      toModel: "moonshotai/kimi-k3",
      provider: "openrouter",
      updatedAt: 0,
    },
  ],
  egressPolicy: {
    providers: {
      anthropic: "direct",
      openai_codex: "direct",
      openai_api: "direct",
      openrouter: "direct",
      antigravity: "direct",
    },
    updatedAt: 0,
  },
  settings: defaultIrisSettings(),
  activeLogins: [],
  connectedEnvironments: [],
};

/** A status socket that never connects, for tests that do not watch the gateway. */
const unreachableSocket = (_url: string, handlers: IrisSocketHandlers) => {
  queueMicrotask(handlers.error);
  return { close: () => {} };
};

const statusReply = () => Response.json(status);
const downReply = () => new Response("upstream down", { status: 503 });

/**
 * A signed-in Iris source whose stored session never expires, so no read reaches the issuer
 * unless the gateway rejects the token. `gateway` answers each status read, `demand` and `wake`
 * stand in for the client activity that lets the interval run, and `statusReads` counts what
 * reached the gateway.
 */
function harness(
  options: {
    /** A gateway answer, or `"drop"` for a connection that fails before any answer. */
    readonly gateway?: (request: HttpClientRequest.HttpClientRequest) => Response | "drop";
    readonly issuer?: (request: HttpClientRequest.HttpClientRequest) => Response;
    readonly refreshToken?: string;
    readonly wake?: Queue.Queue<void>;
    readonly socket?: (url: string, handlers: IrisSocketHandlers) => { readonly close: () => void };
  } = {},
) {
  const counts = { statusReads: 0 };
  const demand = { active: false };
  const secrets = new Map<string, Uint8Array>([
    [
      `usage-limit-source-${Buffer.from(sourceId, "utf8").toString("base64url")}-session`,
      new TextEncoder().encode(
        JSON.stringify({
          accessToken: "token",
          ...(options.refreshToken ? { refreshToken: options.refreshToken } : {}),
          expiresAt: "2099-01-01T00:00:00.000Z",
        }),
      ),
    ],
  ]);
  const http = HttpClient.make((request) =>
    Effect.suspend(() => {
      if (request.url.startsWith("https://auth.test")) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            options.issuer?.(request) ?? new Response("no issuer", { status: 500 }),
          ),
        );
      }
      counts.statusReads += 1;
      const reply = (options.gateway ?? statusReply)(request);
      return reply === "drop"
        ? Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ request, description: "reset by peer" }),
            }),
          )
        : Effect.succeed(HttpClientResponse.fromWeb(request, reply));
    }),
  );
  const layer = Layer.effect(UsageLimitSources.UsageLimitSources, UsageLimitSources.make).pipe(
    Layer.provide(
      Layer.mergeAll(
        noSecrets,
        NodeCrypto.layer,
        Layer.succeed(HttpClient.HttpClient, http),
        Layer.succeed(IrisSocket, options.socket ?? unreachableSocket),
        Layer.succeed(
          ServerSecretStore.ServerSecretStore,
          ServerSecretStore.ServerSecretStore.of({
            get: (name) => Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
            set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
            create: (name, value) => Effect.sync(() => void secrets.set(name, value)),
            getOrCreateRandom: () => Effect.succeed(new Uint8Array()),
            remove: (name) => Effect.sync(() => void secrets.delete(name)),
          }),
        ),
        ServerSettings.layerTest({
          usageLimitSources: {
            [sourceId]: {
              kind: "iris",
              url: "https://iris.test",
              issuer: "https://auth.test/realms/main",
              clientId: "lathe",
              clientSecret: "",
              enabled: true,
            },
          },
        }),
        backgroundPolicyTestLayer({
          shouldRunScopeWork: () => Effect.sync(() => demand.active),
          activityChanges: options.wake ? Stream.fromQueue(options.wake) : Stream.empty,
        }),
      ),
    ),
  );
  return { counts, demand, layer };
}

/** A promise and the function that settles it. */
function signal() {
  let resolve = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/**
 * A gateway whose status socket the test writes to: `send` delivers one
 * snapshot frame per status and `end` closes the socket from the gateway's
 * side. `nextOpen` and `nextCancel` wait for the client to open or drop it.
 */
function liveGateway() {
  let handlers: IrisSocketHandlers | undefined;
  let opened = signal();
  let cancelled = signal();
  const live = {
    opens: 0,
    socket: (_url: string, next: IrisSocketHandlers) => {
      live.opens += 1;
      handlers = next;
      const open = opened;
      opened = signal();
      open.resolve();
      return {
        close: () => {
          const cancel = cancelled;
          cancelled = signal();
          cancel.resolve();
        },
      };
    },
    /** Delivers every status at once, as a busy gateway's burst would arrive. */
    send: (...statuses: ReadonlyArray<GatewaySnapshot>) => {
      for (const snapshot of statuses) {
        handlers?.message(JSON.stringify({ _tag: "Snapshot", snapshot }));
      }
    },
    end: () => handlers?.close(),
    nextOpen: () => {
      const { promise } = opened;
      return Effect.promise(() => promise);
    },
    nextCancel: () => {
      const { promise } = cancelled;
      return Effect.promise(() => promise);
    },
  };
  return live;
}

/** The first published source list whose gateway snapshot matches. */
const firstWhere = (
  sources: UsageLimitSources.UsageLimitSources["Service"],
  matches: (snapshot: UsageLimitSourceSnapshot) => boolean,
) =>
  sources.streamChanges.pipe(
    Stream.filter((snapshots) => snapshots[0] !== undefined && matches(snapshots[0])),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );

/** Runs a refresh to completion, letting its retry pause elapse. */
const refreshThroughRetry = (sources: UsageLimitSources.UsageLimitSources["Service"]) =>
  Effect.gen(function* () {
    const fiber = yield* sources.refresh.pipe(Effect.forkChild);
    yield* TestClock.adjust("10 seconds");
    yield* Fiber.join(fiber);
  });

describe("UsageLimitSources", () => {
  it.effect("keeps the last good reading through one missed poll", () => {
    const gateway = { up: true };
    const { layer } = harness({ gateway: () => (gateway.up ? statusReply() : downReply()) });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* refreshThroughRetry(sources);
      const [fresh] = yield* sources.current;
      expect(fresh?.error).toBeUndefined();

      // One blip, such as a laptop waking before its network, is not an outage.
      gateway.up = false;
      yield* refreshThroughRetry(sources);
      const [blip] = yield* sources.current;
      expect(blip).toEqual(fresh);

      // Two polling intervals with no answer is.
      yield* TestClock.adjust("10 minutes");
      yield* refreshThroughRetry(sources);
      const [failed] = yield* sources.current;
      expect(failed?.error).toContain("503");
      expect(failed?.accounts).toEqual([]);
      // A routed model vanishing from the picker would silently reset every
      // thread that selected it, so an outage must not drop it.
      expect(failed?.proxy?.routes).toEqual([kimi]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("has no routes when the first read fails", () => {
    const { layer } = harness({ gateway: downReply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* refreshThroughRetry(sources);
      const [failed] = yield* sources.current;
      expect(failed?.error).toContain("503");
      expect(failed?.proxy?.routes).toBeUndefined();
    }).pipe(Effect.provide(layer));
  });

  it.effect("retries a failed read once before reporting it", () => {
    let failuresLeft = 0;
    const { counts, layer } = harness({
      gateway: () => (failuresLeft-- > 0 ? downReply() : statusReply()),
    });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      // Settle the boot read first so the scripted failure lands on ours.
      yield* refreshThroughRetry(sources);
      failuresLeft = 1;
      const before = counts.statusReads;
      yield* refreshThroughRetry(sources);
      const [read] = yield* sources.current;
      expect(read?.error).toBeUndefined();
      expect(read?.proxy?.routes).toEqual([kimi]);
      expect(counts.statusReads - before).toBe(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("signs in again through the issuer when the gateway rejects the token", () => {
    const { layer } = harness({
      refreshToken: "refresh",
      gateway: (request) =>
        request.headers["authorization"] === "Bearer fresh"
          ? statusReply()
          : new Response("invalid_token", { status: 401 }),
      issuer: (request) =>
        request.url.endsWith("/openid-configuration")
          ? Response.json({
              device_authorization_endpoint: "https://auth.test/device",
              token_endpoint: "https://auth.test/token",
            })
          : Response.json({ access_token: "fresh", refresh_token: "refresh", expires_in: 300 }),
    });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* refreshThroughRetry(sources);
      const [read] = yield* sources.current;
      expect(read?.error).toBeUndefined();
      expect(read?.proxy?.auth).toEqual({ state: "signedIn" });
    }).pipe(Effect.provide(layer));
  });

  it.effect("reports a token the gateway still rejects after a fresh sign-in", () => {
    const { counts, layer } = harness({
      refreshToken: "refresh",
      gateway: () => new Response("invalid_token", { status: 401 }),
      issuer: (request) =>
        request.url.endsWith("/openid-configuration")
          ? Response.json({
              device_authorization_endpoint: "https://auth.test/device",
              token_endpoint: "https://auth.test/token",
            })
          : Response.json({ access_token: "fresh", refresh_token: "refresh", expires_in: 300 }),
    });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* refreshThroughRetry(sources);
      const before = counts.statusReads;
      yield* refreshThroughRetry(sources);
      const [read] = yield* sources.current;
      expect(read?.error).toContain("401");
      // One read with the old token and one with the new; a rejection is not retried.
      expect(counts.statusReads - before).toBe(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("reads again when a client comes back to a source that failed", () =>
    Effect.gen(function* () {
      const gateway = { up: false };
      const wake = yield* Queue.unbounded<void>();
      const { demand, layer } = harness({
        gateway: () => (gateway.up ? statusReply() : downReply()),
        wake,
      });
      yield* Effect.gen(function* () {
        const sources = yield* UsageLimitSources.UsageLimitSources;
        yield* refreshThroughRetry(sources);
        expect((yield* sources.current)[0]?.error).toContain("503");

        gateway.up = true;
        const recovered = yield* sources.streamChanges.pipe(
          Stream.filter((snapshots) => snapshots[0]?.error === undefined),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        demand.active = true;
        yield* Queue.offer(wake, undefined);
        const [read] = Option.getOrThrow(yield* Fiber.join(recovered));
        expect(read?.proxy?.routes).toEqual([kimi]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("follows the gateway's status stream while a client watches, and only then", () => {
    const live = liveGateway();
    const { layer } = harness({ socket: live.socket });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* refreshThroughRetry(sources);
      expect(live.opens).toBe(0);

      const watching = yield* Scope.make();
      const opened = live.nextOpen();
      yield* sources.watch.pipe(Scope.provide(watching));
      yield* opened;
      live.send({ ...status, inflightTotal: 4 });
      const [followed] = yield* firstWhere(sources, (s) => s.proxy?.inflightTotal === 4);
      expect(followed?.error).toBeUndefined();
      expect(followed?.proxy?.routes).toEqual([kimi]);

      const closed = live.nextCancel();
      yield* Scope.close(watching, Exit.void);
      yield* closed;
      expect(live.opens).toBe(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("marks a gateway live only while its status stream is open", () => {
    const live = liveGateway();
    const { layer } = harness({ socket: live.socket });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* refreshThroughRetry(sources);
      expect((yield* sources.current)[0]?.proxy?.following).toBeUndefined();

      const watching = yield* Scope.make();
      const opened = live.nextOpen();
      yield* sources.watch.pipe(Scope.provide(watching));
      yield* opened;
      live.send({ ...status, inflightTotal: 4 });
      yield* firstWhere(sources, (s) => s.proxy?.following === true);

      // An interval read while the stream is open does not take the mark away.
      yield* refreshThroughRetry(sources);
      expect((yield* sources.current)[0]?.proxy?.following).toBe(true);

      const closed = live.nextCancel();
      yield* Scope.close(watching, Exit.void);
      yield* closed;
      yield* firstWhere(sources, (s) => s.proxy?.following === undefined);
    }).pipe(Effect.provide(layer));
  });

  it.effect("publishes a busy gateway's latest status at most every two seconds", () => {
    const live = liveGateway();
    const { layer } = harness({ socket: live.socket });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* refreshThroughRetry(sources);
      const published: Array<number | undefined> = [];
      yield* sources.streamChanges.pipe(
        Stream.runForEach((snapshots) =>
          Effect.sync(() => void published.push(snapshots[0]?.proxy?.inflightTotal)),
        ),
        Effect.forkScoped,
      );
      const opened = live.nextOpen();
      yield* sources.watch;
      yield* opened;

      live.send({ ...status, inflightTotal: 1 });
      yield* firstWhere(sources, (s) => s.proxy?.inflightTotal === 1);
      live.send({ ...status, inflightTotal: 2 }, { ...status, inflightTotal: 3 });
      // The burst reaches the follower through the body stream, outside the
      // test clock. Either it is already held until the interval ends, or it
      // arrives after the interval and goes out at once; both publish 3.
      yield* TestClock.adjust("2 seconds");
      yield* firstWhere(sources, (s) => s.proxy?.inflightTotal === 3);
      expect(published).not.toContain(2);
    }).pipe(Effect.scoped, Effect.provide(layer));
  });

  it.effect("picks the stream back up when the gateway closes it", () => {
    const live = liveGateway();
    const { layer } = harness({ socket: live.socket });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* refreshThroughRetry(sources);
      const first = live.nextOpen();
      yield* sources.watch;
      yield* first;
      live.send(status);
      yield* firstWhere(sources, (s) => s.proxy?.following === true);

      const second = live.nextOpen();
      live.end();
      // The close reaches the follower through the body stream, outside the
      // test clock. Dropping the live mark is its last step before it waits
      // to reopen, so the clock moves only once it is waiting.
      yield* firstWhere(sources, (s) => s.proxy?.following === undefined);
      yield* TestClock.adjust("1 second");
      yield* second;
      live.send({ ...status, inflightTotal: 2 });
      yield* firstWhere(sources, (s) => s.proxy?.inflightTotal === 2);
      expect(live.opens).toBe(2);
    }).pipe(Effect.scoped, Effect.provide(layer));
  });

  it.effect("keeps malformed source URLs encodable for config subscribers", () =>
    Effect.gen(function* () {
      const sources = yield* UsageLimitSources.make;
      yield* sources.refresh;
      const snapshots = yield* sources.current;
      expect(snapshots.map((source) => source.label)).toEqual([
        "local-hub",
        "opaque-hub",
        "Named hub",
        "hub.test:8317",
        "Usage limit source",
      ]);
      // Only an http(s) hub URL names an endpoint an agent can be sent to.
      expect(snapshots.map((source) => source.origin)).toEqual([
        undefined,
        undefined,
        undefined,
        "https://hub.test:8317",
        undefined,
      ]);
      expect(snapshots[3]?.endpoint).toBe("https://hub.test:8317/team-a");
      expect(() =>
        encodeConfigEvent({
          version: 1,
          type: "usageLimitSourcesUpdated",
          payload: { sources: snapshots },
        }),
      ).not.toThrow();
      expect(snapshots.every((source) => source.error === "No management key configured.")).toBe(
        true,
      );
    }).pipe(
      Effect.provide([
        noSecrets,
        ServerSettings.layerTest({
          usageLimitSources: {
            [UsageLimitSourceId.make("local-hub")]: {
              kind: "cliproxy",
              url: "localhost:8317",
              managementKey: "",
              enabled: true,
            },
            [UsageLimitSourceId.make("opaque-hub")]: {
              kind: "cliproxy",
              url: "file:///tmp/hub",
              managementKey: "",
              enabled: true,
            },
            [UsageLimitSourceId.make("named-hub")]: {
              kind: "cliproxy",
              url: "localhost:8317",
              label: "Named hub",
              managementKey: "",
              enabled: true,
            },
            [UsageLimitSourceId.make("valid-hub")]: {
              kind: "cliproxy",
              url: "https://hub.test:8317/team-a/management.html",
              managementKey: "",
              enabled: true,
            },
            [UsageLimitSourceId.make(" ")]: {
              kind: "cliproxy",
              url: "localhost:8317",
              managementKey: "",
              enabled: true,
            },
          },
        }),
        backgroundPolicyTestLayer({
          shouldRunScopeWork: () => Effect.succeed(false),
          activityChanges: Stream.empty,
        }),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.die("Unexpected network request")),
        ),
        Layer.sync(ServerSecretStore.ServerSecretStore, () => makeMemorySecretStore().store),
        NodeCrypto.layer,
      ]),
      Effect.scoped,
    ),
  );

  it.effect("publishes validated HTTP quotas as display-only accounts", () => {
    const window = { id: "monthly", kind: "monthly", label: "Monthly", usedPercent: 35 };
    const accounts = [
      {
        id: "account",
        label: "External plan",
        providerInstanceId: "work-codex",
        windows: [window],
      },
    ];
    let usedPercent = 35;
    let oversized = false;
    const client = HttpClient.make((request, url) =>
      Effect.sync(() => {
        expect(url.href).toBe("https://quota.test/v1");
        expect(request.headers.authorization).toBe("Bearer test-token");
        return HttpClientResponse.fromWeb(
          request,
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  new TextEncoder().encode(
                    JSON.stringify({
                      version: 1,
                      accounts: [{ ...accounts[0], windows: [{ ...window, usedPercent }] }],
                    }),
                  ),
                );
                if (oversized) controller.enqueue(new Uint8Array(1024 * 1024).fill(32));
                controller.close();
              },
            }),
          ),
        );
      }),
    );
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.make;
      yield* sources.refresh;
      const [snapshot] = yield* sources.current;
      expect(snapshot).toMatchObject({ kind: "http", accounts: [], quotaAccounts: accounts });
      expect(snapshot?.origin).toBeUndefined();
      // The token may scope the dataset, so this source is never shared across environments.
      expect(snapshot?.endpoint).toBeUndefined();
      usedPercent = 101;
      yield* sources.refresh;
      const [failed] = yield* sources.current;
      expect(failed).toMatchObject({
        accounts: [],
        error: "Could not read the HTTP quota source.",
      });
      expect(failed?.quotaAccounts).toBeUndefined();
      usedPercent = 35;
      oversized = true;
      yield* sources.refresh;
      expect((yield* sources.current)[0]).toMatchObject({
        accounts: [],
        error: "Could not read the HTTP quota source.",
      });
    }).pipe(
      Effect.provide([
        Layer.succeed(SecretResolver.SecretResolver, {
          label: (provider) => Effect.succeed(provider),
          read: (references) => Effect.succeed(references.map(() => undefined)),
          invalidate: () => Effect.void,
        }),
        ServerSettings.layerTest({
          usageLimitSources: {
            [UsageLimitSourceId.make("quota")]: {
              kind: "http",
              url: "https://quota.test/v1",
              managementKey: "test-token",
              enabled: true,
            },
          },
        }),
        backgroundPolicyTestLayer({
          shouldRunScopeWork: () => Effect.succeed(false),
          activityChanges: Stream.empty,
        }),
        Layer.succeed(HttpClient.HttpClient, client),
        Layer.sync(ServerSecretStore.ServerSecretStore, () => makeMemorySecretStore().store),
        NodeCrypto.layer,
      ]),
      Effect.scoped,
    );
  });

  it.effect("names an anonymous HTTP quota source by its exact path", () =>
    Effect.gen(function* () {
      const sources = yield* UsageLimitSources.make;
      yield* sources.refresh;
      expect((yield* sources.current).map((source) => source.endpoint)).toEqual([
        "https://quota.test/quota",
        "https://quota.test/quota/",
      ]);
    }).pipe(
      Effect.provide([
        Layer.succeed(SecretResolver.SecretResolver, {
          label: (provider) => Effect.succeed(provider),
          read: (references) => Effect.succeed(references.map(() => undefined)),
          invalidate: () => Effect.void,
        }),
        ServerSettings.layerTest({
          usageLimitSources: {
            [UsageLimitSourceId.make("bare")]: {
              kind: "http",
              url: "https://quota.test/quota",
              managementKey: "",
              enabled: true,
            },
            [UsageLimitSourceId.make("slash")]: {
              kind: "http",
              url: "https://quota.test/quota/",
              managementKey: "",
              enabled: true,
            },
          },
        }),
        backgroundPolicyTestLayer({
          shouldRunScopeWork: () => Effect.succeed(false),
          activityChanges: Stream.empty,
        }),
        Layer.sync(ServerSecretStore.ServerSecretStore, () => makeMemorySecretStore().store),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(JSON.stringify({ version: 1, accounts: [] })),
              ),
            ),
          ),
        ),
        NodeCrypto.layer,
      ]),
    ),
  );

  it.effect("reads a management key from its secret provider", () => {
    const authorizations: Array<string | undefined> = [];
    const keySource = (reference: string) => ({
      provider: SecretProviderId.make("homelab"),
      reference,
    });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.make;
      const snapshots = yield* sources.streamChanges.pipe(
        Stream.filter((next) => next.length > 0),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
      );
      expect(snapshots.map(({ id, error }) => ({ id, error }))).toEqual([
        { id: "resolved-hub", error: undefined },
        {
          id: "unresolved-hub",
          error: "Could not read the management key from its secret provider.",
        },
      ]);
      expect(authorizations).toEqual(["Bearer resolved-key"]);
    }).pipe(
      Effect.provide([
        ServerSettings.layerTest({
          usageLimitSources: {
            [UsageLimitSourceId.make("resolved-hub")]: {
              kind: "cliproxy",
              url: "https://resolved.test",
              managementKey: keySource("cliproxy#key"),
              enabled: true,
            },
            [UsageLimitSourceId.make("unresolved-hub")]: {
              kind: "cliproxy",
              url: "https://unresolved.test",
              managementKey: keySource("missing#key"),
              enabled: true,
            },
          },
        }),
        backgroundPolicyTestLayer({
          shouldRunScopeWork: () => Effect.succeed(false),
          activityChanges: Stream.empty,
        }),
        Layer.succeed(SecretResolver.SecretResolver, {
          label: (provider) => Effect.succeed(provider),
          read: (references) =>
            Effect.succeed(
              references.map((reference) =>
                reference.reference === "cliproxy#key" ? "resolved-key" : undefined,
              ),
            ),
          invalidate: () => Effect.void,
        }),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.sync(() => {
              authorizations.push(request.headers.authorization);
              return HttpClientResponse.fromWeb(request, Response.json({ files: [] }));
            }),
          ),
        ),
        Layer.sync(ServerSecretStore.ServerSecretStore, () => makeMemorySecretStore().store),
        NodeCrypto.layer,
      ]),
      Effect.scoped,
    );
  });

  /** A gateway whose accounts can be pinned and paused, recording each command it is sent. */
  const controlGateway = (names: ReadonlyArray<string>, rejectFirst = false) => {
    const commands: Array<{ readonly procedure: string; readonly body: unknown }> = [];
    let pinned: string | null = null;
    const paused = new Set<string>();
    let reject = rejectFirst;
    const gatewayAccount = (name: string): AccountStatus => ({
      id: `id-${name}`,
      name,
      provider: "anthropic",
      type: "oauth",
      priority: 1,
      state: paused.has(name) ? "paused" : "ready",
      disabled: paused.has(name),
      pinned: pinned === name,
      inflight: 0,
      windows: [],
      health: { state: "ok" },
    });
    const reply = (request: HttpClientRequest.HttpClientRequest) => {
      const procedure = new URL(request.url).pathname.replace("/v2/rpc/", "");
      if (procedure === "gateway.getSnapshot") {
        return Response.json({ ...status, accounts: names.map(gatewayAccount) });
      }
      const body = JSON.parse(
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "{}",
      );
      if (reject) {
        reject = false;
        return new Response("invalid_token", { status: 401 });
      }
      commands.push({ procedure, body });
      if (procedure === "gateway.pinAccount") {
        pinned = body.accountName;
        return Response.json({ pinnedAccount: pinned });
      }
      if (procedure === "gateway.getRelayHistory") {
        return Response.json({ range: body.range, fromMs: 0, toMs: 2, periodMs: 1, periods: [] });
      }
      if (body.disabled) paused.add(body.accountName);
      else paused.delete(body.accountName);
      return Response.json({ accountName: body.accountName, disabled: body.disabled });
    };
    return { commands, reply };
  };
  const control = (account: string, action: "pause" | "resume" | "pin" | "unpin") => ({
    sourceId,
    account: TrimmedNonEmptyString.make(account),
    action,
  });
  const proxyOf = (snapshots: ReadonlyArray<UsageLimitSourceSnapshot>, account: string) =>
    snapshots[0]?.accounts.find((candidate) => candidate.id === account)?.proxy;

  it.effect("pauses, resumes and pins a gateway account, publishing each change", () => {
    const gateway = controlGateway(["claude-1", "claude-2"], true);
    const { layer } = harness({
      gateway: gateway.reply,
      refreshToken: "refresh",
      issuer: freshIssuer,
    });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* sources.refresh;
      // The gateway rejects the first command's token, so it goes out again with a fresh one.
      yield* sources.accountControl(control("claude-1", "pause"));
      expect(proxyOf(yield* sources.current, "claude-1")?.state).toBe("paused");
      yield* sources.accountControl(control("claude-1", "resume"));
      expect(proxyOf(yield* sources.current, "claude-1")?.state).toBe("ready");
      yield* sources.accountControl(control("claude-2", "pin"));
      expect(proxyOf(yield* sources.current, "claude-2")?.pinned).toBe(true);
      expect(gateway.commands).toEqual([
        {
          procedure: "gateway.setAccountDisabled",
          body: { accountName: "claude-1", disabled: true },
        },
        {
          procedure: "gateway.setAccountDisabled",
          body: { accountName: "claude-1", disabled: false },
        },
        { procedure: "gateway.pinAccount", body: { accountName: "claude-2" } },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("unpins an account only while it still holds the gateway's one pin", () => {
    const gateway = controlGateway(["claude-1", "claude-2"]);
    const { layer } = harness({ gateway: gateway.reply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* sources.refresh;
      yield* sources.accountControl(control("claude-2", "pin"));
      yield* sources.accountControl(control("claude-1", "unpin"));
      expect(proxyOf(yield* sources.current, "claude-2")?.pinned).toBe(true);
      yield* sources.accountControl(control("claude-2", "unpin"));
      expect(proxyOf(yield* sources.current, "claude-2")?.pinned).toBeUndefined();
    }).pipe(Effect.provide(layer));
  });

  it.effect("reads the relay's history for a range", () => {
    const gateway = controlGateway([]);
    const { layer } = harness({ gateway: gateway.reply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      const history = yield* sources.relayHistory({ sourceId, range: "7d" });
      expect(history).toEqual({ range: "7d", fromMs: 0, toMs: 2, periodMs: 1, periods: [] });
      expect(gateway.commands).toEqual([
        { procedure: "gateway.getRelayHistory", body: { range: "7d" } },
      ]);
    }).pipe(Effect.provide(layer));
  });

  /** A gateway that answers status reads and records redeem requests. */
  const redeemGateway = (
    outcomes: Array<string | Response | "drop">,
    statusRead: () => Response = statusReply,
  ) => {
    const redeems: Array<{
      path: string;
      authorization: string | undefined;
      body: { accountName: string; creditKind: string; requestId: string };
    }> = [];
    const reply = (request: HttpClientRequest.HttpClientRequest) => {
      const path = new URL(request.url).pathname;
      if (path !== "/v2/rpc/gateway.redeemResetCredit") return statusRead();
      const raw =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "{}";
      redeems.push({
        path,
        authorization: request.headers["authorization"],
        body: JSON.parse(raw),
      });
      const next = outcomes.shift() ?? "reset";
      if (next === "drop") return "drop" as const;
      return typeof next === "string"
        ? Response.json({ accepted: next === "reset", requestId: "echo", outcome: next })
        : next;
    };
    return { redeems, reply };
  };
  const credit = (accountId: string, creditId: string) => ({
    sourceId,
    accountId: TrimmedNonEmptyString.make(accountId),
    creditId: TrimmedNonEmptyString.make(creditId),
  });

  it.effect("redeems a gateway account's weekly reset by kind", () => {
    const gateway = redeemGateway(["reset"]);
    const { layer } = harness({ gateway: gateway.reply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      const result = yield* sources.consumeResetCredit(credit("claude-1@ainslies.us", "weekly"));
      expect(result).toEqual({ outcome: "reset" });
      expect(gateway.redeems).toHaveLength(1);
      expect(gateway.redeems[0]?.path).toBe("/v2/rpc/gateway.redeemResetCredit");
      expect(gateway.redeems[0]?.body.accountName).toBe("claude-1@ainslies.us");
      expect(gateway.redeems[0]?.body.creditKind).toBe("weekly");
      expect(gateway.redeems[0]?.body.requestId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps the request id until the gateway gives a settled answer", () => {
    const gateway = redeemGateway([
      "unconfirmed",
      "rateLimited",
      new Response(JSON.stringify({ error: "upstream" }), { status: 502 }),
      "reset",
      "reset",
    ]);
    const { layer } = harness({ gateway: gateway.reply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      const input = credit("claude-1", "fable");
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const failed = yield* sources.consumeResetCredit(input).pipe(Effect.exit);
        expect(Exit.isFailure(failed)).toBe(true);
      }
      yield* sources.consumeResetCredit(input);
      yield* sources.consumeResetCredit(input);
      const ids = gateway.redeems.map((redeem) => redeem.body.requestId);
      // Unconfirmed, a refusal and a 502 all retry under the first id.
      expect(new Set(ids.slice(0, 4)).size).toBe(1);
      // Only after "reset" does the next redemption get a fresh id.
      expect(ids[4]).not.toBe(ids[3]);
      expect(gateway.redeems[0]?.body.creditKind).toBe("fable");
    }).pipe(Effect.provide(layer));
  });

  it.effect("uses a separate request id per kind on the same account", () => {
    const gateway = redeemGateway(["unconfirmed", "reset"]);
    const { layer } = harness({ gateway: gateway.reply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* sources.consumeResetCredit(credit("claude-1", "weekly")).pipe(Effect.exit);
      yield* sources.consumeResetCredit(credit("claude-1", "fable"));
      const [weekly, fable] = gateway.redeems.map((redeem) => redeem.body.requestId);
      // The gateway refuses an id reused for a different kind.
      expect(fable).not.toBe(weekly);
    }).pipe(Effect.provide(layer));
  });

  it.effect("explains a refusal and rejects an unknown credit", () => {
    const gateway = redeemGateway(["coolingDown"]);
    const { layer } = harness({ gateway: gateway.reply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      const refused = yield* sources
        .consumeResetCredit(credit("claude-1", "weekly"))
        .pipe(Effect.flip);
      expect(refused.detail).toContain("cooling down");
      const unknown = yield* sources
        .consumeResetCredit(credit("claude-1", "full-reset-2611"))
        .pipe(Effect.flip);
      expect(unknown.detail).toContain("weekly or Fable");
      expect(gateway.redeems).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  /** An issuer that hands out the access token "fresh" on refresh. */
  const freshIssuer = (request: HttpClientRequest.HttpClientRequest) =>
    request.url.endsWith("/openid-configuration")
      ? Response.json({
          device_authorization_endpoint: "https://auth.test/device",
          token_endpoint: "https://auth.test/token",
        })
      : Response.json({ access_token: "fresh", refresh_token: "refresh", expires_in: 300 });

  it.effect("keeps the request id when the connection drops", () => {
    const gateway = redeemGateway(["drop", "reset"]);
    const { layer } = harness({ gateway: gateway.reply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      const input = credit("claude-1", "weekly");
      const dropped = yield* sources.consumeResetCredit(input).pipe(Effect.flip);
      expect(dropped.detail).toContain("may have applied");
      yield* sources.consumeResetCredit(input);
      const [first, retry] = gateway.redeems.map((redeem) => redeem.body.requestId);
      expect(retry).toBe(first);
    }).pipe(Effect.provide(layer));
  });

  it.effect("releases the request id on every settled answer", () => {
    const gateway = redeemGateway(["alreadyRedeemed", "noCredit", "nothingToReset", "reset"]);
    const { layer } = harness({ gateway: gateway.reply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      const input = credit("claude-1", "weekly");
      const outcomes = [];
      for (let attempt = 0; attempt < 4; attempt += 1) {
        outcomes.push((yield* sources.consumeResetCredit(input)).outcome);
      }
      expect(outcomes).toEqual(["alreadyRedeemed", "noCredit", "nothingToReset", "reset"]);
      const ids = gateway.redeems.map((redeem) => redeem.body.requestId);
      expect(new Set(ids).size).toBe(4);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps the request id on an answer it does not know", () => {
    const gateway = redeemGateway(["constructor", "reset"]);
    const { layer } = harness({ gateway: gateway.reply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      const input = credit("claude-1", "weekly");
      const unknown = yield* sources.consumeResetCredit(input).pipe(Effect.flip);
      expect(unknown.detail).toContain('"constructor"');
      yield* sources.consumeResetCredit(input);
      const [first, retry] = gateway.redeems.map((redeem) => redeem.body.requestId);
      expect(retry).toBe(first);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "signs in again and redeems under the same id when the gateway rejects the token",
    () => {
      const rejected = () => new Response("invalid_token", { status: 401 });
      const gateway = redeemGateway([rejected(), "reset"]);
      const { layer } = harness({
        gateway: gateway.reply,
        refreshToken: "refresh",
        issuer: freshIssuer,
      });
      return Effect.gen(function* () {
        const sources = yield* UsageLimitSources.UsageLimitSources;
        const result = yield* sources.consumeResetCredit(credit("claude-1", "weekly"));
        expect(result).toEqual({ outcome: "reset" });
        expect(gateway.redeems.map((redeem) => redeem.authorization)).toEqual([
          "Bearer token",
          "Bearer fresh",
        ]);
        const [first, retry] = gateway.redeems.map((redeem) => redeem.body.requestId);
        expect(retry).toBe(first);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("reports a token the gateway still rejects and keeps the request id", () => {
    const rejected = () => new Response("invalid_token", { status: 401 });
    const gateway = redeemGateway([rejected(), rejected(), "reset"]);
    const { layer } = harness({
      gateway: gateway.reply,
      refreshToken: "refresh",
      issuer: freshIssuer,
    });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      const input = credit("claude-1", "weekly");
      const failure = yield* sources.consumeResetCredit(input).pipe(Effect.flip);
      expect(failure.detail).toContain("rejected the session (HTTP 401)");
      expect(gateway.redeems).toHaveLength(2);
      yield* sources.consumeResetCredit(input);
      expect(new Set(gateway.redeems.map((redeem) => redeem.body.requestId)).size).toBe(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("warns when the gateway refuses a redeem as malformed, and keeps the id", () => {
    const logs: Array<{ level: string; message: string }> = [];
    const logger = Logger.make(({ logLevel, message }) => {
      logs.push({ level: logLevel, message: JSON.stringify(message) });
    });
    const gateway = redeemGateway([
      new Response(
        JSON.stringify({ code: "invalid_argument", detail: "Invalid redeemResetCredit payload" }),
        { status: 400 },
      ),
      "reset",
    ]);
    const { layer } = harness({ gateway: gateway.reply });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      const input = credit("claude-1", "fable");
      const failure = yield* sources.consumeResetCredit(input).pipe(Effect.flip);
      expect(failure.detail).toContain("Invalid redeemResetCredit payload");
      const warning = logs.find((log) => log.level === "Warn");
      expect(warning?.message).toContain(sourceId);
      expect(warning?.message).toContain("claude-1");
      expect(warning?.message).toContain("fable");
      yield* sources.consumeResetCredit(input);
      expect(new Set(gateway.redeems.map((redeem) => redeem.body.requestId)).size).toBe(1);
    }).pipe(
      Effect.provide(Layer.mergeAll(layer, Logger.layer([logger], { mergeWithExisting: false }))),
    );
  });

  it.effect("keeps the gateway's accounts and routes when the read after a redeem fails", () => {
    const claude: AccountStatus = {
      id: "claude-1",
      name: "claude-1",
      provider: "anthropic",
      type: "oauth",
      priority: 1,
      state: "ready",
      disabled: false,
      pinned: false,
      inflight: 0,
      windows: [
        { key: "5h", utilization: 0.1, hasData: true },
        { key: "7d", utilization: 0.2, hasData: true },
      ],
      resetCredits: { weekly: 1, usableNow: 1, fable: 0 },
      health: { state: "ok" },
    };
    const pooled: GatewaySnapshot = { ...status, accounts: [claude] };
    const state = { redeemed: false };
    const gateway = redeemGateway(["reset"], () =>
      state.redeemed ? downReply() : Response.json(pooled),
    );
    const { layer } = harness({
      gateway: (request) => {
        const reply = gateway.reply(request);
        if (new URL(request.url).pathname.endsWith("gateway.redeemResetCredit")) {
          state.redeemed = true;
        }
        return reply;
      },
    });
    return Effect.gen(function* () {
      const sources = yield* UsageLimitSources.UsageLimitSources;
      yield* refreshThroughRetry(sources);
      const [before] = yield* sources.current;
      expect(before?.accounts.map((account) => account.id)).toEqual(["claude-1"]);

      const fiber = yield* sources
        .consumeResetCredit(credit("claude-1", "weekly"))
        .pipe(Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      expect(yield* Fiber.join(fiber)).toEqual({ outcome: "reset" });
      const [after] = yield* sources.current;
      expect(after?.accounts.map((account) => account.id)).toEqual(["claude-1"]);
      expect(after?.proxy?.routes).toEqual([kimi]);
    }).pipe(Effect.provide(layer));
  });
});

const NOW = Date.parse("2026-11-13T12:00:00.000Z");
const at = (hours: number) => DateTime.formatIso(DateTime.makeUnsafe(NOW + hours * 3_600_000));
const spent = (id: string, hours: number): ServerProviderUsageWindow => ({
  id,
  kind: "weekly",
  label: id,
  usedPercent: 100,
  resetsAt: at(hours),
});
const hub = (
  accounts: ReadonlyArray<{
    driver?: string;
    models?: ReadonlyArray<string>;
    windows?: ReadonlyArray<ServerProviderUsageWindow>;
    unavailable?: true;
  }>,
): UsageLimitSourceSnapshot => ({
  id: UsageLimitSourceId.make("hub"),
  kind: "cliproxy",
  label: "hub",
  checkedAt: at(0),
  accounts: accounts.map((account, index) => ({
    id: `account-${index}`,
    driver: ProviderDriverKind.make(account.driver ?? "claudeAgent"),
    ...(account.models ? { models: account.models } : {}),
    usageLimits: {
      checkedAt: at(0),
      windows: account.windows ?? [],
      ...(account.unavailable ? { unavailable: { reason: "probeFailed" as const } } : {}),
    },
  })),
});

it.each([
  {
    name: "earliest refill when every account is spent, each at its latest spent window",
    accounts: [
      { windows: [spent("five_hour", 1), spent("seven_day", 3)] },
      { windows: [spent("five_hour", 2)] },
      { driver: "codex", windows: [] },
    ],
    model: "claude-haiku-5-5",
    expected: at(2),
  },
  {
    name: "unknown while an account still has room",
    accounts: [{ windows: [spent("five_hour", 1)] }, { windows: [] }],
    model: "claude-haiku-5-5",
    expected: null,
  },
  {
    name: "unknown while an account could not be read",
    accounts: [{ windows: [spent("five_hour", 1)] }, { unavailable: true as const }],
    model: "claude-haiku-5-5",
    expected: null,
  },
  {
    name: "unknown when a spent window has no reset or already reset",
    accounts: [{ windows: [{ ...spent("five_hour", 1), resetsAt: undefined }] }],
    model: "claude-haiku-5-5",
    expected: null,
  },
  {
    name: "a model-scoped weekly window blocks only its own model",
    accounts: [{ windows: [spent("seven_day_fable", 5)] }],
    model: "claude-haiku-5-5",
    expected: null,
  },
  {
    name: "a model-scoped weekly window blocks its own model",
    accounts: [{ windows: [spent("seven_day_fable", 5)] }],
    model: "claude-fable-5-2",
    expected: at(5),
  },
  // regression: #30778 only the accounts the hub routes the model to can refill it
  {
    name: "an account of another driver the hub routes the model to counts",
    accounts: [
      { driver: "codex", models: ["gpt-5.6-sol"], windows: [spent("five_hour", 3)] },
      { models: ["claude-sonnet-4-6"], windows: [] },
    ],
    model: "gpt-5.6-sol",
    expected: at(3),
  },
])("hub pool reset: $name", ({ accounts, model, expected }) => {
  expect(
    UsageLimitSources.hubPoolResetAt(
      [hub(accounts)],
      ProviderDriverKind.make("claudeAgent"),
      model,
      NOW,
    ),
  ).toBe(expected);
});

it.effect("the reset fallback refreshes its hub, and a stalled hub cannot hold the failure", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const roomLeft = { ...hub([{ windows: [spent("five_hour", 2)] }]), origin: "http://hub.test" };
    const cached = {
      ...roomLeft,
      accounts: roomLeft.accounts.map((account) => ({
        ...account,
        usageLimits: {
          ...account.usageLimits,
          windows: account.usageLimits.windows.map((window) => ({ ...window, usedPercent: 99 })),
        },
      })),
    };
    let current: ReadonlyArray<UsageLimitSourceSnapshot> = [cached];
    let refresh: Effect.Effect<void> = Effect.sync(() => {
      current = [roomLeft];
    });
    const lookup = UsageLimitSources.UsageLimitResetFallback.pipe(
      Effect.flatMap((fallback) =>
        fallback.resetAt(ProviderDriverKind.make("claudeAgent"), "http://hub.test", null),
      ),
      Effect.provide(
        UsageLimitSources.layerResetFallback.pipe(
          Layer.provide(
            Layer.succeed(
              UsageLimitSources.UsageLimitSources,
              UsageLimitSources.UsageLimitSources.of({
                current: Effect.sync(() => current),
                refresh: Effect.suspend(() => refresh),
                streamChanges: Stream.empty,
                watch: Effect.void,
                auth: () => Effect.succeed({ state: "signedOut" as const }),
                accountLogin: () => Effect.succeed({}),
                accountControl: () => Effect.void,
                relayHistory: () => Effect.die("not used by this test"),
                consumeResetCredit: () => Effect.succeed({ outcome: "noCredit" as const }),
              }),
            ),
          ),
        ),
      ),
    );
    // The last poll saw room; the account was spent after it.
    expect(yield* lookup).toBe(at(2));
    current = [cached];
    refresh = Effect.never;
    const stalled = yield* Effect.forkChild(lookup);
    yield* TestClock.adjust("5 seconds");
    expect(yield* Fiber.join(stalled)).toBeNull();
  }),
);

it.effect(
  "keeps checkedAt fresh for pooled multi-environment limits on unchanged polls while ignoring unrelated settings edits",
  () => {
    let usedPercent = 35;
    let pollCount = 0;
    const client = HttpClient.make((request) =>
      Effect.sync(() => {
        if (new URL(request.url).pathname.endsWith("/auth-files")) {
          pollCount += 1;
          return HttpClientResponse.fromWeb(
            request,
            Response.json({
              files: [
                {
                  id: "first.json",
                  auth_index: "a",
                  provider: "codex",
                  email: "first@example.com",
                  id_token: { chatgpt_account_id: "account-a" },
                },
              ],
            }),
          );
        }
        return HttpClientResponse.fromWeb(
          request,
          Response.json({
            status_code: 200,
            body: JSON.stringify({
              plan_type: "pro",
              rate_limit: {
                secondary_window: {
                  used_percent: usedPercent,
                  reset_at: 4070908800,
                  limit_window_seconds: 604800,
                },
              },
            }),
          }),
        );
      }),
    );
    const usageLimitSources = {
      [UsageLimitSourceId.make("hub")]: {
        kind: "cliproxy" as const,
        url: "http://hub.test:8317",
        managementKey: "management-secret",
        enabled: true,
      },
    };
    const otherEnvironmentProvider = (checkedAt: string): ServerProvider => ({
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated", email: "first@example.com", label: "Pro" },
      checkedAt,
      models: [],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt,
        windows: [{ id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 60 }],
      },
    });
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;
        const hubSettings = yield* settings.getSettings;
        const settingsChanges = yield* Queue.unbounded<ServerSettingsValue>();
        const settingsPulled = yield* Queue.unbounded<void>();
        const sources = yield* UsageLimitSources.make.pipe(
          Effect.provideService(
            ServerSettings.ServerSettingsService,
            ServerSettings.ServerSettingsService.of({
              ...settings,
              subscribeChanges: Effect.succeed(
                Stream.fromQueue(settingsChanges).pipe(
                  Stream.tap(() => Queue.offer(settingsPulled, undefined)),
                ),
              ),
            }),
          ),
        );

        const emissions = yield* Queue.unbounded<ReadonlyArray<UsageLimitSourceSnapshot>>();
        yield* sources.streamChanges.pipe(
          Stream.filter((snapshot) => snapshot.length > 0),
          Stream.runForEach((snapshot) => Queue.offer(emissions, snapshot)),
          Effect.forkScoped,
        );
        // Wait for the startup refresh to settle before exercising subsequent refreshes and settings edits.
        const initial = yield* Queue.take(emissions);
        expect(initial[0]?.accounts[0]?.usageLimits.windows[0]?.usedPercent).toBe(35);
        const initialCheckedAt = initial[0]!.checkedAt;
        const peerCheckedAt = DateTime.formatIso(DateTime.makeUnsafe(NOW + 60_000));
        const expectedRefreshedAt = DateTime.formatIso(DateTime.makeUnsafe(NOW + 120_000));

        const hubEnv = EnvironmentId.make("env-hub");
        const peerEnv = EnvironmentId.make("env-peer");
        const pooledFor = (hubSources: ReadonlyArray<UsageLimitSourceSnapshot>) =>
          collectLimitAccounts(
            new Map([
              [
                hubEnv,
                {
                  entry: { target: { label: "Hub" } },
                  serverConfig: { providers: [], usageLimitSources: hubSources },
                },
              ],
              [
                peerEnv,
                {
                  entry: { target: { label: "Peer" } },
                  serverConfig: { providers: [otherEnvironmentProvider(peerCheckedAt)] },
                },
              ],
            ]),
          );

        // Before the hub re-polls, the peer's newer reading wins.
        expect(pooledFor(initial)[0]?.limits.windows[0]?.usedPercent).toBe(60);

        // A successful hub poll with unchanged quota advances checkedAt so the hub wins again.
        yield* TestClock.adjust("2 minutes");
        yield* sources.refresh;
        const refreshed = yield* Queue.take(emissions);
        const refreshedCheckedAt = refreshed[0]!.checkedAt;
        expect(refreshedCheckedAt).toBe(expectedRefreshedAt);
        expect(refreshedCheckedAt > initialCheckedAt).toBe(true);
        expect((yield* sources.current)[0]?.checkedAt).toBe(refreshedCheckedAt);

        // Applying only the compact check-stamp delta keeps the pooled hub reading freshest.
        const stamps = usageLimitSourceCheckStamps(initial, refreshed);
        const clientSources = applyUsageLimitSourceCheckStamps(initial, stamps);
        expect(pooledFor(clientSources)[0]?.limits.checkedAt).toBe(expectedRefreshedAt);
        expect(pooledFor(clientSources)[0]?.limits.windows[0]?.usedPercent).toBe(35);

        // Unrelated settings edits with structurally identical usageLimitSources do not trigger a poll.
        const pollsBeforeSettingsEdit = pollCount;
        const toggled = yield* settings.updateSettings({
          defaultAutoPull: !hubSettings.defaultAutoPull,
        });
        yield* Queue.offer(settingsChanges, {
          ...toggled,
          usageLimitSources: structuredClone(toggled.usageLimitSources),
        });
        yield* Queue.take(settingsPulled);
        const restored = yield* settings.updateSettings({
          defaultAutoPull: hubSettings.defaultAutoPull,
        });
        yield* Queue.offer(settingsChanges, {
          ...restored,
          usageLimitSources: structuredClone(restored.usageLimitSources),
        });
        yield* Queue.take(settingsPulled);
        yield* Effect.yieldNow;
        expect(pollCount).toBe(pollsBeforeSettingsEdit);

        // A real quota change publishes immediately as the very next stream item.
        usedPercent = 52;
        yield* TestClock.adjust("1 minute");
        yield* sources.refresh;
        const updated = yield* Queue.take(emissions);
        expect(updated[0]?.accounts[0]?.usageLimits.windows[0]?.usedPercent).toBe(52);
      }).pipe(Effect.provide(layerUsageTestEnv({ usageLimitSources }, client)));
    });
  },
);

it.effect(
  "subscribes to settings changes before the initial getSettings read so edits in flight are not missed",
  () => {
    const addedSettings: ServerSettingsValue = {
      ...DEFAULT_SERVER_SETTINGS,
      usageLimitSources: {
        [UsageLimitSourceId.make("late-hub")]: {
          kind: "cliproxy",
          url: "http://late-hub.test:8317",
          managementKey: "management-secret",
          enabled: true,
        },
      },
    };
    const client = HttpClient.make((request) =>
      Effect.sync(() => {
        if (new URL(request.url).pathname.endsWith("/auth-files")) {
          return HttpClientResponse.fromWeb(request, Response.json({ files: [] }));
        }
        return HttpClientResponse.fromWeb(request, Response.json({ status_code: 200, body: "{}" }));
      }),
    );
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;
        const changesPubSub = yield* PubSub.unbounded<ServerSettingsValue>();
        const releaseInitialReads = yield* Deferred.make<void>();
        const allInitialReadsStarted = yield* Deferred.make<void>();
        let initialPhase = true;
        let waitingInitialReads = 0;
        let currentSettings: ServerSettingsValue = DEFAULT_SERVER_SETTINGS;

        const sources = yield* UsageLimitSources.make.pipe(
          Effect.provideService(
            ServerSettings.ServerSettingsService,
            ServerSettings.ServerSettingsService.of({
              ...settings,
              getSettings: Effect.suspend(() => {
                // Hold startup getSettings reads (watcher, interval, initial refresh) while an edit lands.
                if (initialPhase) {
                  waitingInitialReads += 1;
                  const notify =
                    waitingInitialReads === 3
                      ? Deferred.succeed(allInitialReadsStarted, undefined)
                      : Effect.void;
                  return notify.pipe(
                    Effect.andThen(Deferred.await(releaseInitialReads)),
                    Effect.as(DEFAULT_SERVER_SETTINGS),
                  );
                }
                return Effect.sync(() => currentSettings);
              }),
              subscribeChanges: PubSub.subscribe(changesPubSub).pipe(
                Effect.map((subscription) => Stream.fromSubscription(subscription)),
              ),
            }),
          ),
        );
        const emissions = yield* Queue.unbounded<ReadonlyArray<UsageLimitSourceSnapshot>>();
        yield* sources.streamChanges.pipe(
          Stream.filter((snapshot) => snapshot.length > 0),
          Stream.runForEach((snapshot) => Queue.offer(emissions, snapshot)),
          Effect.forkScoped,
        );

        yield* Deferred.await(allInitialReadsStarted);
        // Publish the new source while the watcher's initial getSettings is still in flight.
        initialPhase = false;
        currentSettings = addedSettings;
        yield* PubSub.publish(changesPubSub, addedSettings);
        yield* Deferred.succeed(releaseInitialReads, undefined);

        const snapshots = yield* Queue.take(emissions);
        expect(snapshots.map((source) => source.id)).toEqual(["late-hub"]);
      }).pipe(Effect.provide(layerUsageTestEnv({}, client)));
    });
  },
);

it.effect(
  "re-polls secret-backed usage limit sources when secretProviders changes without polling on unrelated settings",
  () => {
    let secretReady = false;
    let pollCount = 0;
    const providerId = SecretProviderId.make("homelab");
    const usageLimitSources = {
      [UsageLimitSourceId.make("hub")]: {
        kind: "cliproxy" as const,
        url: "http://hub.test:8317",
        managementKey: { provider: providerId, reference: "hub-key" },
        enabled: true,
      },
    };
    const client = HttpClient.make((request) =>
      Effect.sync(() => {
        if (new URL(request.url).pathname.endsWith("/auth-files")) {
          pollCount += 1;
          return HttpClientResponse.fromWeb(request, Response.json({ files: [] }));
        }
        return HttpClientResponse.fromWeb(request, Response.json({ status_code: 200, body: "{}" }));
      }),
    );
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;
        const settingsChanges = yield* Queue.unbounded<ServerSettingsValue>();
        const settingsPulled = yield* Queue.unbounded<void>();
        const sources = yield* UsageLimitSources.make.pipe(
          Effect.provideService(
            ServerSettings.ServerSettingsService,
            ServerSettings.ServerSettingsService.of({
              ...settings,
              subscribeChanges: Effect.succeed(
                Stream.fromQueue(settingsChanges).pipe(
                  Stream.tap(() => Queue.offer(settingsPulled, undefined)),
                ),
              ),
            }),
          ),
        );

        const emissions = yield* Queue.unbounded<ReadonlyArray<UsageLimitSourceSnapshot>>();
        yield* sources.streamChanges.pipe(
          Stream.filter((snapshot) => snapshot.length > 0),
          Stream.runForEach((snapshot) => Queue.offer(emissions, snapshot)),
          Effect.forkScoped,
        );
        const initial = yield* Queue.take(emissions);
        expect(initial[0]?.error).toBe(
          "Could not read the management key from its secret provider.",
        );
        expect(pollCount).toBe(0);

        const currentSettings = yield* settings.getSettings;
        const unrelated = yield* settings.updateSettings({
          defaultAutoPull: !currentSettings.defaultAutoPull,
        });
        yield* Queue.offer(settingsChanges, {
          ...unrelated,
          usageLimitSources: structuredClone(unrelated.usageLimitSources),
          secretProviders: structuredClone(unrelated.secretProviders),
        });
        yield* Queue.take(settingsPulled);
        yield* Effect.yieldNow;
        expect(pollCount).toBe(0);

        secretReady = true;
        const withProvider = yield* settings.updateSettings({
          secretProviders: {
            [providerId]: {
              kind: SecretProviderKind.make("vault"),
              label: "Homelab",
              config: { url: "https://vault.test" },
            },
          },
        });
        yield* Queue.offer(settingsChanges, withProvider);
        yield* Queue.take(settingsPulled);
        const recovered = yield* Queue.take(emissions);
        expect(recovered[0]?.error).toBeUndefined();
        expect(pollCount).toBe(1);
      }).pipe(
        Effect.provide(
          layerUsageTestEnv(
            { usageLimitSources },
            client,
            Layer.succeed(
              SecretResolver.SecretResolver,
              SecretResolver.SecretResolver.of({
                label: (provider) => Effect.succeed(provider),
                read: (references) =>
                  Effect.succeed(
                    references.map(() => (secretReady ? "resolved-secret" : undefined)),
                  ),
                invalidate: () => Effect.void,
              }),
            ),
          ),
        ),
      );
    });
  },
);
