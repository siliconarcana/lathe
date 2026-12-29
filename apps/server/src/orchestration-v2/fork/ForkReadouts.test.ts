import { CommandId, NodeId, RunId, ThreadId, TurnItemId } from "@lathe/contracts/baseSchemas";
import type { ReadoutRecordCommand } from "@lathe/contracts/readout";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { readoutTurnItem } from "./ForkReadouts.ts";

const command = (state: ReadoutRecordCommand["readout"]["state"]): ReadoutRecordCommand => ({
  type: "readout.record",
  commandId: CommandId.make("command:readout"),
  threadId: ThreadId.make("thread-1"),
  runId: RunId.make("run-1"),
  nodeId: NodeId.make("node-1"),
  turnItemId: TurnItemId.make("turn-item:readout:thread-1:run-1:tests"),
  readout: {
    id: "tests",
    title: "Tests",
    state,
    progress: { value: 2010, max: 2010 },
    startedAt: "2026-12-04T12:00:00.000Z",
    updatedAt: "2026-12-04T12:01:52.000Z",
  },
});

const now = DateTime.makeUnsafe("2026-12-04T12:01:53.000Z");

describe("readoutTurnItem", () => {
  it("writes a settled readout as a completed item with its final values", () => {
    const item = readoutTurnItem({
      command: command("done"),
      existing: undefined,
      providerThreadId: null,
      providerTurnId: null,
      ordinal: 7,
      now,
    });
    expect(item).toMatchObject({
      type: "readout",
      status: "completed",
      title: "Tests",
      ordinal: 7,
      completedAt: now,
      readout: { id: "tests", progress: { value: 2010, max: 2010 } },
    });
    expect(DateTime.formatIso(item.startedAt!)).toBe("2026-12-04T12:00:00.000Z");
  });

  it("maps failed and stopped readouts to item statuses clients already style", () => {
    const base = {
      existing: undefined,
      providerThreadId: null,
      providerTurnId: null,
      ordinal: 1,
      now,
    };
    expect(readoutTurnItem({ ...base, command: command("failed") }).status).toBe("failed");
    expect(readoutTurnItem({ ...base, command: command("stopped") }).status).toBe("cancelled");
  });

  it("keeps the place of a readout that settled before in the same run", () => {
    const first = readoutTurnItem({
      command: command("failed"),
      existing: undefined,
      providerThreadId: null,
      providerTurnId: null,
      ordinal: 3,
      now,
    });
    const again = readoutTurnItem({
      command: command("done"),
      existing: first,
      providerThreadId: null,
      providerTurnId: null,
      ordinal: 12,
      now,
    });
    expect(again.ordinal).toBe(3);
    expect(again.status).toBe("completed");
  });
});
