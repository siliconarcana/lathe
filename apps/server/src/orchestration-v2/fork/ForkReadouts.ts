/**
 * Fork: the turn item a settled readout is written as. Running values never reach orchestration;
 * the readout hub (fork/readout/ReadoutHub.ts) writes each readout once, when it settles.
 */
import type { ProviderThreadId, ProviderTurnId } from "@lathe/contracts/baseSchemas";
import type {
  OrchestrationV2TurnItem,
  OrchestrationV2TurnItemStatus,
} from "@lathe/contracts/orchestrationV2";
import type { ReadoutRecordCommand, ReadoutState } from "@lathe/contracts/readout";
import * as DateTime from "effect/DateTime";

export type ReadoutTurnItem = Extract<OrchestrationV2TurnItem, { readonly type: "readout" }>;

const ITEM_STATUS = {
  running: "running",
  done: "completed",
  failed: "failed",
  stopped: "cancelled",
} as const satisfies Record<ReadoutState, OrchestrationV2TurnItemStatus>;

export function readoutTurnItem(input: {
  readonly command: ReadoutRecordCommand;
  /** The readout's earlier settlement in this run, when it ran again. */
  readonly existing: ReadoutTurnItem | undefined;
  readonly providerThreadId: ProviderThreadId | null;
  readonly providerTurnId: ProviderTurnId | null;
  readonly ordinal: number;
  readonly now: DateTime.Utc;
}): ReadoutTurnItem {
  const { command, existing } = input;
  const startedAt = DateTime.makeUnsafe(command.readout.startedAt);
  return {
    id: command.turnItemId,
    threadId: command.threadId,
    runId: command.runId,
    nodeId: existing?.nodeId ?? command.nodeId,
    providerThreadId: existing?.providerThreadId ?? input.providerThreadId,
    providerTurnId: existing?.providerTurnId ?? input.providerTurnId,
    nativeItemRef: null,
    parentItemId: null,
    // A readout that runs again keeps its place in the timeline.
    ordinal: existing?.ordinal ?? input.ordinal,
    status: ITEM_STATUS[command.readout.state],
    title: command.readout.title,
    startedAt,
    completedAt: command.readout.state === "running" ? null : input.now,
    updatedAt: input.now,
    type: "readout",
    readout: command.readout,
  };
}
