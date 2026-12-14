import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
} from "@lathe/contracts";
import { pendingFile } from "../../orchestration-v2/LiveFileReview.ts";
import { modelSelectionsEqual } from "@lathe/shared/model";
import { isActiveRun, providerTurnCapabilities } from "../../orchestration-v2/CommandPolicy.ts";
import { queuedRunsInDeliveryOrder } from "../../orchestration-v2/QueuedRunOrder.ts";

type ReviewRecords = Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "turnItems">;

function pendingCommand(projection: ReviewRecords) {
  const request = projection.runtimeRequests.find(
    (r) =>
      r.status === "pending" &&
      r.kind === "command" &&
      r.nativeRequestRef?.driver === "codex" &&
      r.responseCapability.type === "live",
  );
  if (!request) return;
  const item = projection.turnItems.findLast(
    (i) =>
      i.type === "approval_request" && i.requestId === request.id && i.nodeId === request.nodeId,
  );
  // Keep the entire native Codex prompt, including cwd. Special permissions stay in Lathe.
  if (
    item?.type !== "approval_request" ||
    item.requestKind !== "command" ||
    item.status !== "waiting" ||
    item.fullAccessOverride ||
    item.pushHooks ||
    item.options ||
    !item.prompt ||
    item.prompt.length > 16000 ||
    !/\ncwd [^\r\n]+$/.test(item.prompt)
  )
    return;
  return { requestId: request.id, prompt: item.prompt, reason: item.reason ?? null };
}

/** The review list never includes the command, working directory or request id. */
export function reviewKind(projection: ReviewRecords, reviewCommands = true) {
  if (reviewCommands && pendingCommand(projection)) return "command";
  const pending = projection.runtimeRequests.find((r) => r.status === "pending");
  if (!pending) return null;
  return pending.kind === "file-change" ? "file-change" : "host";
}

export function interaction(
  projection: OrchestrationV2ThreadProjection,
  reviewCommands = false,
  reviewFiles = false,
) {
  const active = projection.runs.findLast(
    (run) =>
      run.status === "running" &&
      run.activeAttemptId !== null &&
      projection.providerTurns.some(
        (turn) => turn.runAttemptId === run.activeAttemptId && turn.status === "running",
      ),
  );
  const canSteer =
    active !== undefined &&
    providerTurnCapabilities(projection, active)?.supportsActiveSteering === true;
  const pending = projection.runtimeRequests.filter((r) => r.status === "pending");
  const request = pending.find(
    (r) => r.kind === "user_input" && r.responseCapability.type === "live",
  );
  const item =
    request &&
    projection.turnItems.findLast(
      (i) => i.type === "user_input_request" && i.requestId === request.id,
    );
  const question =
    item?.type === "user_input_request" && item.questions.length === 1 && !item.responseMode
      ? item.questions[0]
      : undefined;
  const prompt =
    request && question && !question.multiSelect
      ? {
          requestId: request.id,
          questionId: question.id,
          text: question.question,
          options: question.options.map((o) => ({ label: o.label, value: o.value ?? o.label })),
          allowCustom: question.allowCustomAnswer ?? true,
        }
      : null;
  const commandApproval = reviewCommands ? pendingCommand(projection) : undefined;
  const fileApproval = reviewFiles ? pendingFile(projection) : undefined;
  return {
    canSteer,
    fileApproval,
    prompt,
    commandApproval,
    needsHost:
      pending.length > Number(!!prompt) + Number(!!commandApproval) + Number(!!fileApproval),
  };
}

export function answerFor(
  projection: OrchestrationV2ThreadProjection,
  requestId: string,
  text: string,
) {
  const { prompt } = interaction(projection);
  if (
    !prompt ||
    prompt.requestId !== requestId ||
    (!prompt.allowCustom && !prompt.options.some((o) => o.value === text))
  )
    return null;
  return { requestId: prompt.requestId, answers: { [prompt.questionId]: text } };
}

function visibleUserMessage(message: OrchestrationV2ConversationMessage) {
  return (
    message.role === "user" &&
    // Direct CLI input arrives through MCP with agent attribution.
    (message.createdBy === "user" ||
      (message.createdBy === "agent" && message.creationSource === "mcp")) &&
    !message.scheduledTaskId &&
    !message.linkedSender &&
    !message.notification &&
    !message.workflowScript &&
    !message.idleCompaction &&
    !message.senderThreadId &&
    !message.delegatedCompletion
  );
}

function heldAppMessage(
  projection: OrchestrationV2ThreadProjection,
  run: OrchestrationV2Run,
  message: OrchestrationV2ConversationMessage,
) {
  return (
    run.status === "queued" &&
    run.queueHeld === true &&
    run.userMessageId === message.id &&
    message.runId === run.id &&
    visibleUserMessage(message) &&
    message.creationSource === "server" &&
    /^[0-9a-f]{64}$/.test(message.id) &&
    !message.context &&
    message.attachments.length === 0 &&
    message.text.length > 0 &&
    message.text.length <= 12000 &&
    !projection.thread.modelSelection.options?.length &&
    modelSelectionsEqual(run.modelSelection, projection.thread.modelSelection)
  );
}

export function heldRunFor(projection: OrchestrationV2ThreadProjection, id: string, text: string) {
  const message = projection.messages.find((m) => m.id === id && m.text === text);
  if (!message) return;
  return projection.runs.find(
    (run) => run.id === message.runId && heldAppMessage(projection, run, message),
  );
}

export function transcript(projection: OrchestrationV2ThreadProjection, reviewQueue = false) {
  // A pending turn has a message but no timeline item. Provider answers can have only an item.
  const visible = new Map(projection.messages.filter(visibleUserMessage).map((m) => [m.id, m]));
  const answers = new Map(
    projection.runtimeRequests
      .filter((r) => r.kind === "user_input" && r.status === "resolved" && r.answers)
      .map((r) => [r.id, r.answers]),
  );
  const messages: Array<{
    id: string;
    role: "user" | "assistant";
    text: string;
    streaming: boolean;
    queued: boolean;
    held?: boolean;
    queueAction?: "start-or-remove" | "remove";
  }> = [];
  for (const item of projection.turnItems) {
    if (item.type === "user_message") {
      const message = visible.get(item.messageId);
      if (!message) continue;
      visible.delete(item.messageId);
      messages.push({
        id: message.id,
        role: "user",
        text: message.text.slice(0, 16000),
        streaming: false,
        queued: false,
      });
    } else if (item.type === "user_input_request" && item.questions.length === 1) {
      const question = item.questions[0];
      if (!question || question.multiSelect) continue;
      const value = answers.get(item.requestId)?.[question.id];
      if (typeof value !== "string") continue;
      const answer = question.options.find((option) => option.value === value)?.label ?? value;
      messages.push({
        id: item.id + ":question",
        role: "assistant",
        text: question.question.slice(0, 16000),
        streaming: false,
        queued: false,
      });
      messages.push({
        id: item.id + ":answer",
        role: "user",
        text: answer.slice(0, 16000),
        streaming: false,
        queued: false,
      });
    } else if (item.type === "assistant_message" && item.parentItemId === null) {
      const content = item.textOmitted
        ? projection.messages.find((m) => m.id === item.messageId)?.text
        : item.text;
      if (content)
        messages.push({
          id: item.messageId,
          role: "assistant",
          text: content.slice(0, 16000),
          streaming: item.streaming,
          queued: false,
        });
    }
  }
  const action = projection.runs.some(isActiveRun) ? "remove" : "start-or-remove";
  for (const run of queuedRunsInDeliveryOrder(projection)) {
    const m = visible.get(run.userMessageId);
    if (m?.runId === run.id)
      messages.push({
        id: m.id,
        role: "user",
        text: m.text.slice(0, 16000),
        streaming: false,
        queued: true,
        held: run.queueHeld === true,
        ...(reviewQueue && heldAppMessage(projection, run, m) ? { queueAction: action } : {}),
      });
  }
  const plan = projection.plans.findLast(
    (p) => p.kind === "proposed_plan" && p.status !== "superseded",
  );
  const proposal =
    plan &&
    projection.turnItems.findLast((i) => i.type === "proposed_plan" && i.planId === plan.id);
  const markdown =
    proposal?.type === "proposed_plan"
      ? proposal.markdown
      : plan?.kind === "proposed_plan"
        ? plan.markdown
        : null;

  return { messages: messages.slice(-50), plan: markdown?.slice(0, 16000) ?? null };
}
