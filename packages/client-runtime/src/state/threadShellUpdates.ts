import { applyThreadDependenciesRemoved, applyThreadDependencyAdded } from "@lathe/contracts";
import * as DateTime from "effect/DateTime";

import type {
  AddThreadDependencyInput,
  RemoveThreadDependenciesInput,
  SetThreadHighlightInput,
  SetThreadStarredInput,
  SetThreadDoneHighlightMutedInput,
  PinThreadInput,
  ReorderActiveThreadInput,
  ReorderPinnedThreadInput,
  SetThreadAutoSettleInput,
  SnoozeThreadInput,
  UnsettleThreadInput,
  UpdateThreadMetadataInput,
} from "../operations/commands.ts";
import { resolveSnoozeReminder } from "./threadSettled.ts";
import type { ThreadShellUpdate } from "./threadCommandQueue.ts";

/** What each thread command does to the thread's shell row, shown before the server answers. */

// Until accepted, a thread with work or a question in progress stays: the server may refuse it.
export const settle: ThreadShellUpdate = (thread, now, accepted) =>
  !accepted &&
  (thread.pendingRuntimeRequest !== null ||
    ["preparing", "queued", "starting", "running", "waiting"].includes(thread.status))
    ? thread
    : {
        ...thread,
        pendingRuntimeRequest: null,
        settledOverride: "settled",
        settledAt: thread.settledOverride === "settled" ? (thread.settledAt ?? now) : now,
        unsettledAt: thread.activeOrderKey == null ? thread.unsettledAt : null,
        activeOrderKey: null,
        activeOrderAt: null,
        pinnedAt: null,
        pinOrderKey: null,
        snoozedAt: null,
        snoozedUntil: null,
        snoozeReminder: null,
        dependencies: [],
      };

export const unsettle =
  (input: Pick<UnsettleThreadInput, "reason" | "restoreUnsettledAt">): ThreadShellUpdate =>
  (thread, now) => ({
    ...thread,
    settledOverride: input.reason === "user" ? "active" : null,
    settledAt: null,
    unsettledAt:
      thread.settledOverride === "active"
        ? (thread.unsettledAt ?? null)
        : input.restoreUnsettledAt === undefined
          ? now
          : input.restoreUnsettledAt === null
            ? null
            : DateTime.makeUnsafe(input.restoreUnsettledAt),
  });

export const snooze =
  (input: Pick<SnoozeThreadInput, "snoozedUntil" | "reminder">): ThreadShellUpdate =>
  (thread, now, accepted) =>
    (!accepted &&
      ((thread.pendingRuntimeRequest !== null &&
        thread.pendingRuntimeRequest.kind !== "user_input") ||
        ["preparing", "queued", "starting"].includes(thread.status))) ||
    !(Date.parse(input.snoozedUntil) > DateTime.toEpochMillis(now))
      ? thread
      : {
          ...thread,
          snoozedUntil: DateTime.makeUnsafe(input.snoozedUntil),
          snoozedAt: now,
          snoozeReminder: resolveSnoozeReminder(
            {
              snoozedUntil:
                thread.snoozedUntil == null ? null : DateTime.formatIso(thread.snoozedUntil),
              snoozeReminder: thread.snoozeReminder,
            },
            input.reminder,
          ),
          dependencies: (thread.dependencies ?? []).filter((link) => link.satisfiedAt !== null),
        };

export const unsnooze: ThreadShellUpdate = (thread) => ({
  ...thread,
  snoozedUntil: null,
  snoozedAt: null,
  snoozeReminder: null,
});

export const addDependency =
  (input: AddThreadDependencyInput): ThreadShellUpdate =>
  (thread, now, accepted) =>
    !accepted &&
    (thread.pendingRuntimeRequest !== null ||
      ["preparing", "queued", "starting"].includes(thread.status))
      ? thread
      : {
          ...unsnooze(thread, now, accepted),
          dependencies: applyThreadDependencyAdded(thread.dependencies, {
            dependsOnThreadId: input.dependsOnThreadId,
            linkedAt: DateTime.formatIso(now),
          }),
        };

export const removeDependencies =
  (input: RemoveThreadDependenciesInput): ThreadShellUpdate =>
  (thread) => ({
    ...thread,
    dependencies: applyThreadDependenciesRemoved(thread.dependencies, input),
  });

export const setHighlight =
  (input: SetThreadHighlightInput): ThreadShellUpdate =>
  (thread) => ({ ...thread, highlightColor: input.color });

export const setStarred =
  (input: SetThreadStarredInput): ThreadShellUpdate =>
  (thread) => ({ ...thread, starred: input.starred });

export const setDoneHighlightMuted =
  (input: SetThreadDoneHighlightMutedInput): ThreadShellUpdate =>
  (thread) => ({ ...thread, doneHighlightMuted: input.muted });

export const setAutoSettle =
  (input: Pick<SetThreadAutoSettleInput, "enabled">): ThreadShellUpdate =>
  (thread, now) => ({
    ...thread,
    autoSettleDisabledAt: input.enabled ? null : (thread.autoSettleDisabledAt ?? now),
  });

export const pin =
  (input: Pick<PinThreadInput, "orderKey">): ThreadShellUpdate =>
  (thread, now) => ({
    ...thread,
    pinnedAt: thread.pinnedAt ?? now,
    pinOrderKey: thread.pinnedAt == null ? (input.orderKey ?? null) : thread.pinOrderKey,
    ...(thread.settledOverride === "settled"
      ? { settledOverride: "active" as const, settledAt: null, unsettledAt: now }
      : {}),
    snoozedUntil: null,
    snoozedAt: null,
    snoozeReminder: null,
    dependencies: [],
  });

export const unpin: ThreadShellUpdate = (thread) => ({
  ...thread,
  pinnedAt: null,
  pinOrderKey: null,
});

export const reorderPin =
  (input: Pick<ReorderPinnedThreadInput, "orderKey">): ThreadShellUpdate =>
  (thread) => ({ ...thread, pinOrderKey: input.orderKey });

export const reorderActive =
  (input: Pick<ReorderActiveThreadInput, "orderKey">): ThreadShellUpdate =>
  (thread, now) => ({ ...thread, activeOrderKey: input.orderKey, activeOrderAt: now });

// Shown at once, so a composer that releases its accepted pick keeps showing it.
export const setModelSelection =
  (input: Required<Pick<UpdateThreadMetadataInput, "modelSelection">>): ThreadShellUpdate =>
  (thread) => ({ ...thread, modelSelection: input.modelSelection });
