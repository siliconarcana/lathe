import { EnvironmentId, ProjectId, ThreadId } from "@lathe/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { partitionThreadList } from "./threadList.ts";

function shell(id: string, snoozedUntil: string | null): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title: id,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
  };
  return thread as EnvironmentThreadShell;
}

describe("partitionThreadList", () => {
  it("lists stars across sections in scope without duplicating normal rows or search hits", () => {
    const pinned = {
      ...shell("pinned", null),
      pinnedAt: "2026-04-10T00:00:00.000Z",
      starred: true,
    };
    const snoozed = { ...shell("later", "2099-04-11T09:00:00.000Z"), starred: true };
    const settled = { ...shell("done", null), settledOverride: "settled" as const, starred: true };
    const partition = partitionThreadList({
      threads: [
        settled,
        pinned,
        snoozed,
        shell("ordinary", null),
        { ...pinned, projectId: ProjectId.make("other") },
        { ...pinned, archivedAt: "2026-04-10T11:00:00.000Z" },
      ],
      scopedProjectKeys: new Set(["env-a:project-a"]),
      now: "2026-04-10T12:00:00.000Z",
    });
    expect(partition.starredThreads).toEqual([pinned, snoozed, settled]);
    expect(partition.pinnedThreads).toEqual([pinned]);
    expect(partition.snoozedThreads).toEqual([snoozed]);
    expect(partition.settledThreads).toEqual([settled]);
    expect(partition.searchableThreads.map((thread) => thread.id)).toEqual([
      "pinned",
      "ordinary",
      "later",
      "done",
    ]);
  });

  it("orders snoozed threads by wake time, missing or invalid wakes first, ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });
});
