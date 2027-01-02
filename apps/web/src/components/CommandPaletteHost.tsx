import { useNavigate } from "@tanstack/react-router";
import { useStableCallback } from "../hooks/useStableCallback";
import { roadmapHref } from "./roadmap/roadmapThread.logic";
import { useToggleRoadmap } from "./sidebar/mainAppLocation";
import { useRoadmapAvailability } from "./roadmap/useRoadmapThreadActions";
import { registerCommands } from "../shortcuts/dispatcher";
import { lazy, useEffect, Suspense, useRef, useState, type ReactNode } from "react";

import {
  dispatchCommandPalette,
  getCommandPaletteReturnFocus,
  isCommandPalettePopupMounted,
  useCommandPaletteMount,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import { ComposerHandleContext } from "../composerHandleContext";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { ThreadContextDragGhost } from "./chat/ThreadContextDragGhost";
import type { CommandPaletteReturnContext } from "./CommandPalette.logic";
import { CommandDialog } from "./ui/command";

const LazyCommandPaletteDialog = lazy(() =>
  import("./CommandPalette").then((module) => ({
    default: module.CommandPaletteDialog,
  })),
);

export function CommandPalette({ children }: { children: ReactNode }) {
  useCommandPaletteMount();
  const state = useCommandPaletteStore();
  const [dialogMounted, setDialogMounted] = useState(state.open);
  if (state.open && !dialogMounted) {
    setDialogMounted(true);
  }
  const setOpen = (open: boolean) => dispatchCommandPalette({ _tag: "SetOpen", open });
  const openChildSearch = (mode: "files" | "content", context: CommandPaletteReturnContext) =>
    dispatchCommandPalette({ _tag: "OpenChildSearch", mode, context });
  const composerHandleRef = useRef<ChatComposerHandle | null>(null);
  // Fork: roadmap. Opens Today; without a roadmap on the home the chord stays free.
  const navigate = useNavigate();
  const roadmapSupported = useRoadmapAvailability().supported;
  const toggleRoadmap = useStableCallback(useToggleRoadmap(roadmapHref({ view: "today" })));
  // oxlint-disable-next-line lathe/no-unreasoned-state-sync -- registers the roadmap shortcuts with the global command dispatcher while the palette is mounted
  useEffect(
    () =>
      registerCommands(
        {
          "roadmap.open": (event) => {
            event.preventDefault();
            event.stopPropagation();
            dispatchCommandPalette({ _tag: "SetOpen", open: false });
            void navigate({ href: roadmapHref({ view: "today" }) });
          },
          "roadmap.toggle": (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat) return;
            dispatchCommandPalette({ _tag: "SetOpen", open: false });
            void toggleRoadmap();
          },
        },
        { when: () => roadmapSupported },
      ),
    [navigate, roadmapSupported, toggleRoadmap],
  );
  const submenuEscapeRef = useRef<(() => boolean) | null>(null);

  return (
    <ComposerHandleContext value={composerHandleRef}>
      <ThreadContextDragGhost />
      <CommandDialog
        open={state.open}
        onOpenChange={(open, eventDetails) => {
          // Held Escape emits repeat keydowns; only a fresh press should step back or close.
          if (!open && eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
            eventDetails.cancel();
            return;
          }
          if (!open && eventDetails.reason === "escape-key" && state.mode !== "command") {
            eventDetails.cancel();
            dispatchCommandPalette({ _tag: "BackToCommand" });
            return;
          }
          if (
            !open &&
            eventDetails.reason === "escape-key" &&
            state.mode === "command" &&
            submenuEscapeRef.current?.()
          ) {
            eventDetails.cancel();
            return;
          }
          const closedBeforePopupMounted = !open && !isCommandPalettePopupMounted();
          setOpen(open);
          if (closedBeforePopupMounted) {
            requestAnimationFrame(() => {
              if (useCommandPaletteStore.getState().open || isCommandPalettePopupMounted()) return;
              const target = getCommandPaletteReturnFocus();
              if (target instanceof HTMLElement && target.isConnected) {
                target.focus();
              }
            });
          }
        }}
      >
        <div className="contents" inert={state.open}>
          {children}
        </div>
        {dialogMounted ? (
          <Suspense fallback={null}>
            <LazyCommandPaletteDialog
              mode={state.mode}
              session={state.session}
              openIntent={state.openIntent}
              setOpen={setOpen}
              openChildSearch={openChildSearch}
              initialContext={state.restoredSearch}
              submenuEscapeRef={submenuEscapeRef}
            />
          </Suspense>
        ) : null}
      </CommandDialog>
    </ComposerHandleContext>
  );
}
