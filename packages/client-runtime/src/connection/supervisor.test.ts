import { EnvironmentId } from "@lathe/contracts/baseSchemas";
import * as Queue from "effect/Queue";
import { connectionRouteId } from "./routes.ts";
import { BearerConnectionTarget, RelayConnectionTarget } from "./model.ts";
import { BearerConnectionProfile } from "./catalog.ts";
import { WS_METHODS } from "@lathe/contracts/rpc";
import type { ServerConfig, ServerConfigStreamEvent } from "@lathe/contracts/server";
import { describe, expect, it } from "@effect/vitest";

import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import * as References from "effect/References";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import type { WsRpcProtocolClient } from "../rpc/protocol.ts";

import type { ConnectionCatalogEntry, ConnectionRoute } from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionDriver from "./driver.ts";
import { SshConnectionProfile } from "./catalog.ts";
import {
  ConnectionBlockedError,
  ConnectionTransientError,
  PrimaryConnectionTarget,
  SshConnectionTarget,
  type ConnectionAttemptError,
  type ConnectionTarget,
  type NetworkStatus,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "./model.ts";
import * as RpcSession from "../rpc/session.ts";

import * as EnvironmentSupervisor from "./supervisor.ts";
import * as ConnectionWakeups from "./wakeups.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});

const TARGET_ENTRY: ConnectionCatalogEntry = {
  target: TARGET,
  profile: Option.none(),
  enabled: true,
};

const PREPARED_CONNECTION: PreparedConnection = {
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  httpBaseUrl: TARGET.httpBaseUrl,
  socketUrl: "wss://environment.example.test/ws",
  httpAuthorization: null,
  target: TARGET,
};

const TEST_RPC_CLIENT = {} as WsRpcProtocolClient;

function preparedFor(target: ConnectionTarget): PreparedConnection {
  return { ...PREPARED_CONNECTION, target };
}

function transient(message = "Connection failed.") {
  return new ConnectionTransientError({
    reason: "transport",
    detail: message,
  });
}

function blocked(message = "Authentication required.") {
  return new ConnectionBlockedError({
    reason: "authentication",
    detail: message,
  });
}

function awaitState(
  state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>,
  predicate: (value: SupervisorConnectionState) => boolean,
) {
  return SubscriptionRef.changes(state).pipe(
    Stream.filter(predicate),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
}

const makeHarness = Effect.fn("TestConnectionHarness.make")(function* (options?: {
  readonly networkStatus?: NetworkStatus;
  readonly prepare?: (
    attempt: number,
    target: ConnectionTarget,
  ) => Effect.Effect<PreparedConnection, ConnectionAttemptError>;
  readonly ready?: (attempt: number) => Effect.Effect<void, ConnectionAttemptError>;
  readonly release?: (attempt: number) => Effect.Effect<void>;
  readonly probe?: (attempt: number) => Effect.Effect<void, ConnectionAttemptError>;
  readonly configEvents?: Stream.Stream<ServerConfigStreamEvent> | undefined;
  readonly initialConfig?: (attempt: number) => Effect.Effect<ServerConfig, ConnectionAttemptError>;
  readonly serverGetConfig?: (
    attempt: number,
  ) => Effect.Effect<ServerConfig, ConnectionAttemptError>;
  readonly checkRoute?: (route: ConnectionRoute) => Effect.Effect<ConnectionDriver.RouteCheck>;
  readonly checkHost?: (prepared: PreparedConnection) => Effect.Effect<ConnectionDriver.RouteCheck>;
  readonly preflight?: (route: ConnectionRoute) => Effect.Effect<ConnectionDriver.RoutePreflight>;
  readonly inboundFrames?: Effect.Effect<number>;
  readonly awaitingReply?: (attempt: number) => Effect.Effect<boolean>;
}) {
  const networkStatus = yield* SubscriptionRef.make<NetworkStatus>(
    options?.networkStatus ?? "online",
  );
  const prepareCount = yield* Ref.make(0);
  const sessionCount = yield* Ref.make(0);
  const releaseCount = yield* Ref.make(0);
  const wakeups = yield* SubscriptionRef.make<{
    readonly sequence: number;
    readonly reason: ConnectionWakeups.ConnectionWakeup;
  }>({
    sequence: 0,
    reason: "application-active",
  });
  const closedSessions = yield* Ref.make<
    ReadonlyArray<Deferred.Deferred<never, ConnectionTransientError>>
  >([]);

  const connectivity = Connectivity.Connectivity.of({
    status: SubscriptionRef.get(networkStatus),
    changes: SubscriptionRef.changes(networkStatus),
  });

  const prepare = Effect.fn("TestConnectionDriver.prepare")(function* (target: ConnectionTarget) {
    const attempt = yield* Ref.updateAndGet(prepareCount, (count) => count + 1);
    if (options?.prepare) {
      return yield* options.prepare(attempt, target);
    }
    return PREPARED_CONNECTION;
  });

  const checkRoute = (route: ConnectionRoute) =>
    options?.checkRoute?.(route) ?? Effect.succeed<ConnectionDriver.RouteCheck>("unchecked");

  const connectRoute = Effect.fn("TestConnectionDriver.connectRoute")(function* (
    target: ConnectionTarget,
    reportProgress: (progress: ConnectionDriver.ConnectionDriverProgress) => Effect.Effect<void>,
  ) {
    yield* reportProgress({ stage: "preparing" });
    const prepared = yield* prepare(target);
    yield* reportProgress({ stage: "opening", prepared });

    const attempt = yield* Ref.updateAndGet(sessionCount, (count) => count + 1);
    const closed = yield* Deferred.make<never, ConnectionTransientError>();
    yield* Ref.update(closedSessions, (sessions) => [...sessions, closed]);

    const session = yield* Effect.acquireRelease(
      Effect.succeed({
        client: options?.serverGetConfig
          ? ({
              [WS_METHODS.serverGetConfig]: () => options.serverGetConfig!(attempt),
            } as unknown as WsRpcProtocolClient)
          : TEST_RPC_CLIENT,
        initialConfig:
          options?.initialConfig?.(attempt) ??
          Effect.die(new Error("Initial config is not used by supervisor tests.")),
        subscribeServerConfig: () =>
          options?.configEvents ??
          Stream.fromEffect(
            (options?.initialConfig?.(attempt) ?? Effect.never).pipe(Effect.orDie),
          ).pipe(
            Stream.map((config) => ({ version: 1 as const, type: "snapshot" as const, config })),
          ),
        ready: options?.ready?.(attempt) ?? Effect.void,
        probe: options?.probe?.(attempt) ?? Effect.void,
        inboundFrames: options?.inboundFrames ?? Effect.succeed(0),
        awaitingReply: options?.awaitingReply?.(attempt) ?? Effect.succeed(false),
        closed: Deferred.await(closed),
      } satisfies RpcSession.RpcSession),
      () =>
        Ref.update(releaseCount, (count) => count + 1).pipe(
          Effect.andThen(options?.release?.(attempt) ?? Effect.void),
        ),
    );

    yield* reportProgress({ stage: "synchronizing", prepared });
    yield* session.ready;
    return { prepared, session } satisfies ConnectionDriver.RouteConnection;
  });

  const connect = Effect.fn("TestConnectionDriver.connect")(function* (
    entry: ConnectionCatalogEntry,
    reportProgress: (progress: ConnectionDriver.ConnectionDriverProgress) => Effect.Effect<void>,
  ) {
    yield* reportProgress({ stage: "preparing" });
    return { ...(yield* connectRoute(entry.target, reportProgress)), refusedRouteIds: [] };
  });

  const layerDependencies = Layer.mergeAll(
    Layer.succeed(Random.Random, {
      nextDoubleUnsafe: () => 1 - Number.EPSILON,
      nextIntUnsafe: () => 0,
    }),
    Layer.succeed(Connectivity.Connectivity, connectivity),
    Layer.succeed(
      ConnectionWakeups.ConnectionWakeups,
      ConnectionWakeups.ConnectionWakeups.of({
        changes: SubscriptionRef.changes(wakeups).pipe(
          Stream.drop(1),
          Stream.map((event) => event.reason),
        ),
      }),
    ),
    Layer.succeed(
      ConnectionDriver.ConnectionDriver,
      ConnectionDriver.ConnectionDriver.of({
        connect,
        preflight: (_entry, route) =>
          options?.preflight?.(route) ??
          checkRoute(route).pipe(
            Effect.map((check): ConnectionDriver.RoutePreflight =>
              check === "answered" ? "ready" : check,
            ),
          ),
        checkHost: (prepared) =>
          options?.checkHost?.(prepared) ??
          Effect.succeed<ConnectionDriver.RouteCheck>("unchecked"),
      }),
    ),
  );

  return {
    dependencies: layerDependencies,
    prepareCount,
    sessionCount,
    releaseCount,
    setNetworkStatus: (status: NetworkStatus) => SubscriptionRef.set(networkStatus, status),
    wake: (reason: ConnectionWakeups.ConnectionWakeup) =>
      SubscriptionRef.update(wakeups, (event) => ({
        sequence: event.sequence + 1,
        reason,
      })),
    closeLatestSession: Effect.fn("TestConnectionHarness.closeLatestSession")(function* (
      exit: Exit.Exit<never, ConnectionTransientError> = Exit.fail(transient("Session closed.")),
    ) {
      const sessions = yield* Ref.get(closedSessions);
      const latest = sessions.at(-1);
      if (latest) {
        yield* Deferred.done(latest, exit);
      }
    }),
  };
});

const sshTarget = new SshConnectionTarget({
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  connectionId: "ssh:devbox",
});
const sshEntry: ConnectionCatalogEntry = {
  target: sshTarget,
  profile: Option.some(
    new SshConnectionProfile({
      connectionId: sshTarget.connectionId,
      environmentId: TARGET.environmentId,
      label: TARGET.label,
      target: { alias: "devbox", hostname: "devbox", username: null, port: null },
    }),
  ),
  enabled: true,
};

it.effect("gives an SSH route time to start its remote server before timing out", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness({
      prepare: (_attempt, target) =>
        Effect.sleep("40 seconds").pipe(Effect.as(preparedFor(target))),
    });
    const supervisor = yield* EnvironmentSupervisor.make(sshEntry, {
      initiallyDesired: true,
    }).pipe(Effect.provide(harness.dependencies));

    yield* awaitState(
      supervisor.state,
      (state) => state.phase === "connecting" && state.stage === "preparing",
    );
    yield* TestClock.adjust("40 seconds");
    const connected = yield* awaitState(supervisor.state, (state) => state.phase === "connected");

    expect(connected).toMatchObject({ attempt: 1, lastFailure: null });
    expect(yield* Ref.get(harness.prepareCount)).toBe(1);
  }).pipe(Effect.provide(TestClock.layer())),
);

it.effect("logs a setup timeout with the route kinds and the budget it used", () => {
  const logs: Array<{ readonly message: unknown; readonly annotations: unknown }> = [];
  const logger = Logger.make(({ message, fiber }) => {
    const [text] = Array.isArray(message) ? message : [message];
    logs.push({ message: text, annotations: fiber.getRef(References.CurrentLogAnnotations) });
  });
  return Effect.gen(function* () {
    const harness = yield* makeHarness({
      prepare: (_attempt, target) =>
        Effect.sleep("40 seconds").pipe(Effect.as(preparedFor(target))),
      ready: () => Effect.never,
    });
    const supervisor = yield* EnvironmentSupervisor.make(sshEntry, {
      initiallyDesired: true,
    }).pipe(Effect.provide(harness.dependencies));

    yield* awaitState(
      supervisor.state,
      (state) => state.phase === "connecting" && state.stage === "preparing",
    );
    // Preparation does not count against the setup budget.
    yield* TestClock.adjust("40 seconds");
    yield* awaitState(
      supervisor.state,
      (state) => state.phase === "connecting" && state.stage === "synchronizing",
    );
    yield* TestClock.adjust("135 seconds");
    yield* awaitState(supervisor.state, (state) => state.phase === "backoff");

    const timeouts = logs.filter((entry) => entry.message === "Connection setup timed out.");
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0]?.annotations).toMatchObject({
      "environment.id": TARGET.environmentId,
      "connection.route.kinds": "ssh",
      "connection.establishment.budget_ms": 60_000,
    });
  }).pipe(
    Effect.provide(
      Layer.merge(TestClock.layer(), Logger.layer([logger], { mergeWithExisting: false })),
    ),
  );
});

describe("EnvironmentSupervisor attempt log", () => {
  const currentLog = (supervisor: EnvironmentSupervisor.EnvironmentSupervisor["Service"]) =>
    Stream.runHead(supervisor.attemptLog!).pipe(Effect.map(Option.getOrThrow));
  const steps = (log: ReadonlyArray<EnvironmentSupervisor.ConnectionAttemptLogEntry>) =>
    log.map((entry) => ({
      attempt: entry.attempt,
      kind: entry.kind,
      ...(entry.kind === "stage" ? { stage: entry.stage } : {}),
      ...(entry.kind === "failed" ? { detail: entry.error.detail } : {}),
    }));

  it.effect("records each attempt's stages, its failure, and when it retries", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({
        prepare: (attempt) =>
          attempt === 1
            ? Effect.fail(transient("Relay connection timed out."))
            : Effect.succeed(PREPARED_CONNECTION),
      });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      const failed = yield* currentLog(supervisor);
      expect(steps(failed)).toEqual([
        { attempt: 1, kind: "started" },
        { attempt: 1, kind: "stage", stage: "preparing" },
        { attempt: 1, kind: "failed", detail: "Relay connection timed out." },
        { attempt: 1, kind: "retrying" },
      ]);
      const retrying = failed.at(-1)!;
      const delay = retrying.kind === "retrying" ? retrying.retryAt - retrying.at : 0;
      // The first rung waits between one and two seconds.
      expect(delay).toBeGreaterThanOrEqual(1_000);
      expect(delay).toBeLessThanOrEqual(2_000);

      yield* TestClock.adjust(delay);
      yield* awaitState(supervisor.state, (state) => state.phase === "connected");
      expect(steps(yield* currentLog(supervisor)).slice(4)).toEqual([
        { attempt: 2, kind: "started" },
        { attempt: 2, kind: "stage", stage: "preparing" },
        { attempt: 2, kind: "stage", stage: "opening" },
        { attempt: 2, kind: "stage", stage: "synchronizing" },
        { attempt: 2, kind: "connected" },
      ]);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("records a blocked attempt without a retry", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ prepare: () => Effect.fail(blocked()) });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "blocked");
      const log = yield* currentLog(supervisor);
      expect(steps(log).map((entry) => entry.kind)).toEqual(["started", "stage", "failed"]);
      const failure = log.at(-1)!;
      expect(failure.kind === "failed" && failure.error._tag).toBe("ConnectionBlockedError");
    }),
  );

  it.effect("keeps only the newest entries", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ prepare: () => Effect.fail(transient()) });
      const supervisor = yield* EnvironmentSupervisor.make(TARGET_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(harness.dependencies));

      yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      // Four entries an attempt, so twenty failed attempts overflow the log.
      for (let step = 0; step < 20; step += 1) {
        // The longest backoff rung, so every attempt has retried.
        yield* TestClock.adjust(300_000);
        yield* awaitState(supervisor.state, (state) => state.phase === "backoff");
      }
      yield* awaitState(
        supervisor.state,
        (state) => state.phase === "backoff" && state.attempt >= 20,
      );
      const log = yield* currentLog(supervisor);
      expect(log).toHaveLength(EnvironmentSupervisor.ATTEMPT_LOG_LIMIT);
      expect(steps(log).at(-1)?.kind).toBe("retrying");
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

const environmentId = EnvironmentId.make("environment-1");
const RELAY = new RelayConnectionTarget({ environmentId, label: "Host" });
const LEARNED = new BearerConnectionTarget({
  environmentId,
  label: "Host",
  connectionId: "learned:environment-1:https://old.example.test",
});
const RELAY_ENTRY: ConnectionCatalogEntry = {
  target: RELAY,
  profile: Option.none(),
  enabled: true,
};
const LEARNED_THEN_RELAY_ENTRY: ConnectionCatalogEntry = {
  target: LEARNED,
  profile: Option.some(
    new BearerConnectionProfile({
      connectionId: LEARNED.connectionId,
      environmentId,
      label: "Host",
      httpBaseUrl: "https://old.example.test/",
      wsBaseUrl: "wss://old.example.test/",
      learned: true,
      authorization: "t3-connect",
    }),
  ),
  alternateRoutes: [{ target: RELAY, profile: Option.none() }],
  enabled: true,
};

it.effect("a resume does not adopt a route withdrawn while its replacement connected", () =>
  Effect.gen(function* () {
    const wakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
    const probed = yield* Deferred.make<void>();
    const replacementDialing = yield* Deferred.make<void>();
    const finishReplacement = yield* Deferred.make<void>();
    let dials = 0;

    const dependencies = Layer.mergeAll(
      Layer.succeed(
        Connectivity.Connectivity,
        Connectivity.Connectivity.of({ status: Effect.succeed("online"), changes: Stream.never }),
      ),
      Layer.succeed(
        ConnectionWakeups.ConnectionWakeups,
        ConnectionWakeups.ConnectionWakeups.of({ changes: Stream.fromQueue(wakeups) }),
      ),
      Layer.succeed(
        ConnectionDriver.ConnectionDriver,
        ConnectionDriver.ConnectionDriver.of({
          connect: () =>
            Effect.gen(function* () {
              dials += 1;
              const dial = dials;
              // The relay stops answering, so the resume's replacement falls back to the other route.
              const target = dial === 2 ? LEARNED : RELAY;
              if (dial === 2) {
                yield* Deferred.succeed(replacementDialing, undefined);
                yield* Deferred.await(finishReplacement);
              }
              return {
                prepared: {
                  environmentId,
                  label: "Host",
                  httpBaseUrl: "https://host.example.test",
                  socketUrl: "wss://host.example.test/ws",
                  httpAuthorization: null,
                  target,
                },
                session: {
                  client: {} as WsRpcProtocolClient,
                  initialConfig: Effect.never,
                  subscribeServerConfig: () => Stream.never,
                  ready: Effect.void,
                  probe: Deferred.succeed(probed, undefined).pipe(Effect.andThen(Effect.never)),
                  inboundFrames: Effect.succeed(0),
                  awaitingReply: Effect.succeed(false),
                  closed: Effect.never,
                },
                refusedRouteIds: [],
              };
            }),
          preflight: () => Effect.succeed("silent"),
          checkHost: () => Effect.succeed("unchecked"),
        }),
      ),
    );

    const supervisor = yield* EnvironmentSupervisor.make(LEARNED_THEN_RELAY_ENTRY, {
      initiallyDesired: true,
      initialPreferredRouteId: Option.some(connectionRouteId(RELAY)),
    }).pipe(Effect.provide(dependencies));
    const connected = (generation: number) =>
      SubscriptionRef.changes(supervisor.state).pipe(
        Stream.filter((state) => state.phase === "connected" && state.generation === generation),
        Stream.runHead,
      );

    yield* connected(1);
    yield* Queue.offer(wakeups, "application-active-probe");
    yield* Deferred.await(probed);
    yield* TestClock.adjust("150 millis");
    yield* Deferred.await(replacementDialing);

    yield* supervisor.updateEntry!(RELAY_ENTRY);
    yield* Deferred.succeed(finishReplacement, undefined);
    yield* connected(2);

    const active = Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared));
    expect(connectionRouteId(active.target)).toBe(connectionRouteId(RELAY));
  }),
);
