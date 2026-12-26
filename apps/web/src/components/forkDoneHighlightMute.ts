/**
 * Fork: done-highlight mute. A muted thread shows no Done highlight and raises no completion
 * notification. Failures, requests and plans still surface.
 */
import { isDoneHighlightMuted } from "@lathe/contracts/forkOrchestration";
import type { ContextMenuItem } from "@lathe/contracts/ipc";
import type { ThreadSnoozeShell } from "@lathe/client-runtime/state/thread-settled";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../i18n/messages";
import { isSnoozedForNotification } from "./ThreadNotificationCoordinator.logic";
import type { ThreadActionMenuId, ThreadActionMenuState } from "./threadActionMenu.logic";

/** The notification gate drops completions, never requests or failures, while this holds. */
export function isCompletionSilencedForNotification(
  thread: ThreadSnoozeShell & { readonly doneHighlightMuted?: boolean | undefined },
  completedAt: number | null,
  now: number,
): boolean {
  return isDoneHighlightMuted(thread) || isSnoozedForNotification(thread, completedAt, now);
}

export function doneHighlightMuteMenuItems(
  state: ThreadActionMenuState,
  resolve: MessageResolver = m,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  if (state.supports.doneHighlightMute !== true) return [];
  return [
    state.doneHighlightMuted === true
      ? {
          id: "done-highlight-unmute",
          label: resolve(msg("Unmute completions")),
          icon: "bell",
        }
      : {
          id: "done-highlight-mute",
          label: resolve(msg("Mute completions")),
          icon: "bell-off",
        },
  ];
}
