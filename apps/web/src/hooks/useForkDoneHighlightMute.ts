/**
 * Fork: done-highlight mute. The thread menu's mute entries, shared by the sidebar's thread
 * menu, the chat header's thread menu and the command palette.
 */
import { thrownErrorMessage } from "@lathe/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@lathe/client-runtime/state/runtime";
import type { EnvironmentId } from "@lathe/contracts/baseSchemas";
import type { ScopedThreadRef } from "@lathe/contracts/environment";
import { msg, useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../state/server";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";

/** Whether the environment's server understands the done-highlight.set fork update. */
export function readEnvironmentSupportsDoneHighlightMute(environmentId: EnvironmentId): boolean {
  return (
    appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.environment.capabilities
      .threadDoneHighlightMute === true
  );
}

export function useDoneHighlightMuteActions() {
  const m = useMessages();
  const setMuted = useOrchestrationCommand(threadEnvironment.setDoneHighlightMuted, {
    reportFailure: false,
  });
  /** Runs a mute entry and returns true, or returns false for any other action. */
  const handleMenuAction = (action: string, threadRef: ScopedThreadRef): boolean => {
    if (action !== "done-highlight-mute" && action !== "done-highlight-unmute") return false;
    void (async () => {
      const result = await setMuted({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, muted: action === "done-highlight-mute" },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Failed to change completion muting")),
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), m) ??
              m(msg("An error occurred.")),
          }),
        );
      }
    })();
    return true;
  };
  return { handleMenuAction };
}
