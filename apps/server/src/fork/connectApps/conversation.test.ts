import {
  NodeId,
  MessageId,
  RunId,
  RuntimeRequestId,
  ProviderSessionId,
  ProviderDriverKind,
  TurnItemId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
} from "@lathe/contracts";
import { assert, it } from "@effect/vitest";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import { answerFor, interaction, transcript } from "./conversation.ts";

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
