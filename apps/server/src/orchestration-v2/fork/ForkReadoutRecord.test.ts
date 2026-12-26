import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@lathe/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@lathe/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Layer from "effect/Layer";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import { CodexProviderCapabilities } from "../Adapters/CodexAdapterSupport.ts";
import * as EffectOutbox from "../EffectOutbox.ts";
import * as Orchestrator from "../Orchestrator.ts";
import * as ProjectionStore from "../ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import { readoutTurnItemId } from "../../fork/readout/ReadoutHub.ts";
import type * as ProviderAdapter from "@lathe/provider-core/server/ProviderAdapter";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for record controls"),
} as ProviderAdapter.ProviderAdapter["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(layerDatabase)),
  EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "readout-record" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const projectId = ProjectId.make("project:readout-record");
const threadId = ThreadId.make("thread:readout-record");
const sessionId = ProviderSessionId.make("session:readout-record");
const providerThreadId = ProviderThreadId.make("provider-thread:readout-record");
const runId = RunId.make("run:readout-record");
const firstAttemptId = RunAttemptId.make("attempt:readout-record:1");
const originalRoot = NodeId.make("node:readout-record:original");
const originalTurnId = ProviderTurnId.make("provider-turn:readout-record:original");
const messageId = MessageId.make("message:readout-record");
const now = DateTime.makeUnsafe("2026-11-11T20:00:00.000Z");

/** A settled readout is written once as a turn item and keeps its place when it settles again. */
it.effect("writes a settled readout as a turn item that keeps its place", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create-readout-record"),
      threadId,
      projectId,
      title: "Readout record",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* projections.apply({
      id: EventId.make("readout-record:session"),
      type: "provider-session.attached",
      threadId,
      occurredAt: now,
      payload: {
        id: sessionId,
        driver: adapter.driver,
        providerInstanceId: instanceId,
        status: "ready",
        cwd: "/repo",
        model: modelSelection.model,
        capabilities: CodexProviderCapabilities,
        createdAt: now,
        updatedAt: now,
        lastError: null,
      },
    });
    yield* projections.apply({
      id: EventId.make("readout-record:provider-thread"),
      type: "provider-thread.updated",
      threadId,
      occurredAt: now,
      payload: {
        id: providerThreadId,
        driver: adapter.driver,
        providerInstanceId: instanceId,
        providerSessionId: sessionId,
        appThreadId: threadId,
        ownerNodeId: null,
        nativeThreadRef: { driver: adapter.driver, nativeId: "native-thread", strength: "strong" },
        nativeConversationHeadRef: null,
        status: "idle",
        firstRunOrdinal: 1,
        lastRunOrdinal: 1,
        handoffIds: [],
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
      },
    });
    yield* projections.apply({
      id: EventId.make("readout-record:run"),
      type: "run.created",
      threadId,
      occurredAt: now,
      payload: {
        id: runId,
        threadId,
        ordinal: 1,
        providerInstanceId: instanceId,
        modelSelection,
        providerThreadId,
        userMessageId: messageId,
        rootNodeId: originalRoot,
        activeAttemptId: firstAttemptId,
        status: "running",
        requestedAt: now,
        startedAt: now,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      },
    });
    yield* projections.apply({
      id: EventId.make("readout-record:attempt-1"),
      type: "run-attempt.created",
      threadId,
      occurredAt: now,
      payload: {
        id: firstAttemptId,
        runId,
        attemptOrdinal: 1,
        rootNodeId: originalRoot,
        providerInstanceId: instanceId,
        providerThreadId,
        providerTurnId: null,
        reason: "initial",
        status: "running",
        startedAt: now,
        completedAt: null,
      },
    });

    // The first attempt reached the provider; the card is asked on that turn.
    yield* projections.apply({
      id: EventId.make("readout-record:turn"),
      type: "provider-turn.updated",
      threadId,
      occurredAt: now,
      payload: {
        id: originalTurnId,
        providerThreadId,
        nodeId: originalRoot,
        runAttemptId: firstAttemptId,
        nativeTurnRef: null,
        ordinal: 1,
        status: "running",
        startedAt: now,
        completedAt: null,
      },
    });

    const turnItemId = readoutTurnItemId(threadId, runId, "tests");
    const settle = (commandId: string, state: "done" | "failed", value: number) =>
      orchestrator.dispatch({
        type: "readout.record",
        commandId: CommandId.make(commandId),
        threadId,
        runId,
        nodeId: originalRoot,
        turnItemId,
        readout: {
          id: "tests",
          title: "Tests",
          state,
          progress: { value, max: 10 },
          startedAt: "2026-11-11T19:59:00.000Z",
          updatedAt: "2026-11-11T20:00:00.000Z",
        },
      });
    const readItem = projections
      .getThreadRecords(threadId, ["turnItems"], { turnItemTypes: ["readout"], messageRoles: [] })
      .pipe(
        Effect.map((records) => {
          const item = records.turnItems.find((candidate) => candidate.id === turnItemId);
          return item?.type === "readout" ? item : undefined;
        }),
      );

    yield* settle("readout-record:failed", "failed", 7);
    const failed = yield* readItem;
    assert.equal(failed?.status, "failed");
    assert.equal(failed?.readout.progress?.value, 7);
    assert.equal(failed?.providerTurnId, originalTurnId);

    // The agent fixes the failure and runs the same readout again.
    yield* settle("readout-record:done", "done", 10);
    const done = yield* readItem;
    assert.equal(done?.status, "completed");
    assert.equal(done?.readout.progress?.value, 10);
    assert.equal(done?.ordinal, failed?.ordinal);
  }).pipe(Effect.provide(layerTest)),
);
