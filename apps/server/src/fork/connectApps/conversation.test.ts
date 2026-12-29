import {
  NodeId,
  MessageId,
  RunId,
  RuntimeRequestId,
  ProviderSessionId,
  TurnItemId,
  ThreadId,
} from "@lathe/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@lathe/contracts/orchestrationV2";
import { ProviderDriverKind } from "@lathe/contracts/providerInstance";
import { assert, it } from "@effect/vitest";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import { answerFor, interaction, transcript, heldRunFor, reviewKind } from "./conversation.ts";

const requestId = RuntimeRequestId.make("question");
const nodeId = NodeId.make("node");
const shell = liveThreadShell(ThreadId.make("example"));
const now = shell.updatedAt;
const fixture = (question: "pending" | "resolved"): OrchestrationV2ThreadProjection => ({
  ...idleThreadProjection(shell),
  runtimeRequests: [
    {
      id: requestId,
      nodeId,
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "user_input",
      status: question,
      responseCapability: {
        type: "live",
        providerSessionId: ProviderSessionId.make("session"),
      },
      createdAt: now,
      resolvedAt: null,
      ...(question === "resolved" ? { answers: { aspect: "keep" } } : {}),
    },
  ],
  turnItems: [
    {
      id: TurnItemId.make("item"),
      threadId: shell.id,
      runId: null,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "pending",
      title: null,
      startedAt: now,
      completedAt: null,
      updatedAt: now,
      type: "user_input_request",
      requestId,
      questions: [
        {
          id: "aspect",
          header: "Image",
          question: "Keep the ratio?",
          options: [{ label: "Yes", value: "keep", description: "Leave it alone" }],
          allowCustomAnswer: false,
        },
      ],
    },
  ],
});

it("a single live question accepts its own options once and both sides see the answer", () => {
  const pending = fixture("pending");
  assert.strictEqual(interaction(pending).prompt?.text, "Keep the ratio?");
  assert.isNull(answerFor(pending, "unrelated", "keep"));
  assert.isNull(answerFor(pending, requestId, "wrong"));
  assert.deepEqual(answerFor(pending, requestId, "keep"), {
    requestId,
    answers: { aspect: "keep" },
  });
  const answered = fixture("resolved");
  assert.isNull(answerFor(answered, requestId, "keep"));
  assert.deepEqual(
    transcript(answered).messages.map((m) => m.text),
    ["Keep the ratio?", "Yes"],
  );
});

it("a sensitive request stays in Lathe", () => {
  const pending = fixture("pending");
  const restricted: OrchestrationV2ThreadProjection = {
    ...pending,
    runtimeRequests: pending.runtimeRequests.map((r) => ({ ...r, kind: "auth_refresh" })),
  };
  assert.isTrue(interaction(restricted).needsHost);
  assert.isNull(answerFor(restricted, requestId, "keep"));
});

it("only shows a live command for explicit review and retires it after a native decision", () => {
  const pending = fixture("pending");
  const prompt = "git status --short\ncwd /work/feedback";
  const command: OrchestrationV2ThreadProjection = {
    ...pending,
    runtimeRequests: pending.runtimeRequests.map((r) => ({
      ...r,
      kind: "command",
      nativeRequestRef: {
        driver: ProviderDriverKind.make("codex"),
        nativeId: "exec",
        strength: "strong",
      },
    })),
    turnItems: pending.turnItems
      .filter((item) => item.type === "user_input_request")
      .map((item) => ({
        ...item,
        type: "approval_request",
        status: "waiting",
        requestId,
        requestKind: "command",
        prompt,
      })),
  };
  assert.isTrue(interaction(command).needsHost);
  assert.isUndefined(interaction(command).commandApproval);
  const review = interaction(command, true);
  assert.equal(reviewKind(command), "command");
  assert.equal(
    reviewKind({
      ...command,
      runtimeRequests: command.runtimeRequests.map((r) => ({ ...r, kind: "file-change" })),
    }),
    "file-change",
  );
  assert.equal(
    reviewKind({
      ...command,
      runtimeRequests: command.runtimeRequests.map((r) => ({ ...r, status: "resolved" })),
    }),
    null,
  );
  assert.equal(reviewKind({ ...command, turnItems: [] }), "host");
  assert.deepEqual(review.commandApproval, { requestId, prompt, reason: null });
  assert.isFalse(review.needsHost);
  assert.isUndefined(
    interaction(
      {
        ...command,
        runtimeRequests: command.runtimeRequests.map((r) => ({ ...r, status: "resolved" })),
      },
      true,
    ).commandApproval,
  );
  assert.isTrue(
    interaction(
      {
        ...command,
        runtimeRequests: command.runtimeRequests.map((r) => ({
          ...r,
          responseCapability: { type: "not_resumable", reason: "closed" },
        })),
      },
      true,
    ).needsHost,
  );
});

it("includes direct Lathe CLI messages and excludes internal and cross-thread input", () => {
  const base = fixture("pending");
  const runId = RunId.make("native-run");
  const inputs = [
    { text: "Web correction", createdBy: "user", creationSource: "web" },
    { text: "CLI correction", createdBy: "agent", creationSource: "mcp" },
    { text: "Internal", createdBy: "system", creationSource: "server" },
    {
      text: "Delegated",
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: ThreadId.make("other"),
    },
  ] as const;
  const messages = inputs.map((input, n) => ({
    ...input,
    id: MessageId.make("m" + n),
    threadId: shell.id,
    role: "user" as const,
    nodeId,
    runId,
    attachments: [],
    streaming: false,
    createdAt: now,
    updatedAt: now,
  }));
  const projection: OrchestrationV2ThreadProjection = {
    ...base,
    messages,
    turnItems: messages.map((m, ordinal) => ({
      ...m,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      title: null,
      startedAt: now,
      completedAt: now,
      type: "user_message" as const,
      inputIntent: "turn_start" as const,
      id: TurnItemId.make("item" + ordinal),
      messageId: m.id,
      ordinal,
      status: "completed" as const,
    })),
  };
  assert.deepEqual(
    transcript(projection).messages.map((m) => m.text),
    ["Web correction", "CLI correction"],
  );
});

it("keeps paused app messages distinct from scheduled delivery and targets the reviewed text only", () => {
  const base = fixture("resolved");
  const messages = ["normal", "paused", "native"].map((text, index) => ({
    id: MessageId.make(String(index).repeat(64)),
    threadId: shell.id,
    role: "user" as const,
    createdBy: "user" as const,
    creationSource: index === 2 ? ("web" as const) : ("server" as const),
    text,
    nodeId,
    runId: RunId.make(text),
    attachments: [],
    streaming: false,
    createdAt: now,
    updatedAt: now,
  }));
  const runs = messages.map((message, index) => ({
    id: message.runId,
    ordinal: index + 1,
    threadId: shell.id,
    userMessageId: message.id,
    modelSelection: shell.modelSelection,
    providerInstanceId: shell.providerInstanceId,
    status: "queued" as const,
    queueHeld: index !== 0,
    queuePosition: 3 - index,
    requestedAt: now,
    startedAt: null,
    completedAt: null,
    providerThreadId: null,
    rootNodeId: null,
    activeAttemptId: null,
    checkpointId: null,
    contextHandoffId: null,
  }));
  const projection = { ...base, messages, runs, turnItems: [] };
  const rows = transcript(projection, true).messages;
  assert.deepEqual(
    rows.map((m) => [m.text, m.held === true, m.queueAction]),
    [
      ["native", true, undefined],
      ["paused", true, "start-or-remove"],
      ["normal", false, undefined],
    ],
  );
  const paused = messages[1]!;
  assert.equal(heldRunFor(projection, paused.id, paused.text)?.id, paused.runId);
  assert.isUndefined(heldRunFor(projection, paused.id, "earlier version"));
  const changed = {
    ...projection,
    runs: runs.map((run) => ({
      ...run,
      modelSelection: { ...run.modelSelection, options: [{ id: "fastMode", value: true }] },
    })),
  };
  assert.isUndefined(heldRunFor(changed, paused.id, paused.text));
  assert.isUndefined(transcript(changed, true).messages[1]?.queueAction);
  assert.isUndefined(heldRunFor(projection, messages[0]!.id, "normal"));
  assert.isUndefined(heldRunFor(projection, messages[2]!.id, "native"));
  assert.isUndefined(transcript(projection).messages[1]?.queueAction);
  const busy = {
    ...projection,
    runs: [...runs, { ...runs[0]!, id: RunId.make("busy"), status: "running" as const }],
  };
  assert.equal(transcript(busy, true).messages[1]?.queueAction, "remove");
});
