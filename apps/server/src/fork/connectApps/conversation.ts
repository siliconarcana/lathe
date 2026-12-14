import type { OrchestrationV2ThreadProjection } from "@lathe/contracts";
import { providerTurnCapabilities } from "../../orchestration-v2/CommandPolicy.ts";

function pendingCommand(projection: OrchestrationV2ThreadProjection) {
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

export function interaction(projection: OrchestrationV2ThreadProjection, reviewCommands = false) {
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
  return {
    canSteer,
    prompt,
    commandApproval,
    needsHost: pending.length > Number(!!prompt) + Number(!!commandApproval),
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

export function transcript(projection: OrchestrationV2ThreadProjection) {
  // A pending turn has a message but no timeline item. Provider answers can have only an item.
  const visible = new Map(
    projection.messages
      .filter(
        (m) =>
          m.role === "user" &&
          // Direct CLI input arrives through MCP with agent attribution.
          (m.createdBy === "user" || (m.createdBy === "agent" && m.creationSource === "mcp")) &&
          !m.scheduledTaskId &&
          !m.linkedSender &&
          !m.notification &&
          !m.workflowScript &&
          !m.idleCompaction &&
          !m.senderThreadId &&
          !m.delegatedCompletion,
      )
      .map((m) => [m.id, m]),
  );
  const answers = new Map(
    projection.runtimeRequests
      .filter((r) => r.kind === "user_input" && r.status === "resolved" && r.answers)
      .map((r) => [r.id, r.answers]),
  );
  const messages = [];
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
  const queued = new Set(projection.runs.filter((r) => r.status === "queued").map((r) => r.id));
  for (const m of visible.values()) {
    if (m.runId && queued.has(m.runId))
      messages.push({
        id: m.id,
        role: "user",
        text: m.text.slice(0, 16000),
        streaming: false,
        queued: true,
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
