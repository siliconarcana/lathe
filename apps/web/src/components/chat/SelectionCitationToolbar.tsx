import { useAtomValue } from "@effect/atom-react";
import { resolveShortcutCommand, type ShortcutMatchContext } from "~/keybindings";
import { isEditableFocused } from "~/lib/editableFocus";
import { primaryServerKeybindingsAtom } from "~/state/server";
import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type Citation,
} from "@lathe/contracts/assistantCitations";
import type { MessageId } from "@lathe/contracts/baseSchemas";
import { isDocumentCitation } from "@lathe/shared/assistantCitations";
import {
  type MouseEvent as ReactMouseEvent,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  captureAssistantTextSelection,
  withCiteClick,
  type AssistantCitationSourceAnchor,
  type AssistantTextSelector,
} from "~/lib/assistantTextSelection";
import {
  intersectSelectionRects,
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
  selectionClipRects,
} from "~/lib/selectionActions";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { readLocalApi } from "../../localApi";
import { AssistantSelectionMenu } from "./AssistantSelectionMenu";
import { usePortalContainer } from "../ui/portal-container";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";

export type CapturedSelection = {
  source: HTMLElement;
  selector: AssistantTextSelector;
  range: Range;
};

/**
 * Floating actions for text selected inside `viewport`: Cite, Comment when
 * the surface takes comments, Ask in side chat and Read from here. Each surface
 * says which elements it quotes (`sourceSelector`) and how a selection becomes
 * a citation (`toCitation`, which must be stable across renders).
 */
export function SelectionCitationToolbar({
  viewport,
  sourceSelector,
  toCitation,
  onCite,
  getShortcutContext,
  onComment,
  onAskInSideChat,
  readFromHere,
  contextMenu = false,
}: {
  viewport: HTMLElement | null;
  sourceSelector?: string;
  toCitation: (captured: CapturedSelection) => Citation | null;
  getShortcutContext?: ((target?: EventTarget | null) => ShortcutMatchContext) | undefined;
  onCite?:
    | ((citation: Citation, sourceAnchor: AssistantCitationSourceAnchor) => boolean)
    | undefined;
  onComment?:
    | ((citation: Citation, sourceAnchor: AssistantCitationSourceAnchor) => void)
    | undefined;
  /** Starts a side chat whose unsent draft cites the selection; false keeps the selection. */
  onAskInSideChat?: ((citation: Citation) => boolean) | undefined;
  /** Reads a reply aloud from the start of the selection. */
  readFromHere?:
    | {
        readonly canRead: (messageId: MessageId) => boolean;
        readonly read: (messageId: MessageId, node: Node, offset: number) => void;
      }
    | undefined;
  /** Offer the same actions, plus Copy, when the selection is right-clicked. */
  contextMenu?: boolean;
}) {
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  // The menu reads the latest callbacks without re-subscribing on each render.
  const hasCiteAction = useEffectEvent(() => onCite !== undefined);
  const hasCommentAction = useEffectEvent(() => onComment !== undefined);
  const runMenuChoice = useEffectEvent(
    (
      choice: "cite" | "comment" | "copy" | null,
      citation: Citation,
      sourceAnchor: AssistantCitationSourceAnchor,
    ) => {
      if (choice === "cite") onCite?.(citation, sourceAnchor);
      else if (choice === "comment") onComment?.(citation, sourceAnchor);
      // Copying through the document keeps the surface's markdown-aware copy handler.
      else if (choice === "copy") view.document.execCommand("copy");
    },
  );

  // oxlint-disable-next-line lathe/no-unreasoned-state-sync -- listens for contextmenu on the viewport to offer the selection actions in the native menu
  useEffect(() => {
    if (!viewport || !contextMenu) return;
    const onContextMenu = (event: MouseEvent) => {
      const captured = captureAssistantTextSelection(viewport, view.getSelection(), sourceSelector);
      const citation = captured ? toCitation(captured) : null;
      if (!captured || !citation || !captured.range.intersectsNode(event.target as Node)) return;
      event.preventDefault();
      const sourceAnchor = { source: captured.source, range: captured.range, viewport };
      const tooLong = citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
      void readLocalApi()
        ?.contextMenu.show(
          [
            ...(hasCiteAction()
              ? [{ id: "cite" as const, label: "Cite in chat", disabled: tooLong }]
              : []),
            ...(hasCommentAction()
              ? [{ id: "comment" as const, label: "Add comment", disabled: tooLong }]
              : []),
            { id: "copy" as const, label: "Copy" },
          ],
          { x: event.clientX, y: event.clientY },
        )
        .then((choice) => runMenuChoice(choice, citation, sourceAnchor));
    };
    viewport.addEventListener("contextmenu", onContextMenu);
    return () => viewport.removeEventListener("contextmenu", onContextMenu);
  }, [contextMenu, sourceSelector, toCitation, view, viewport]);
  const [selection, setSelection] = useState<{
    citation: Citation;
    placement: Pick<
      Parameters<typeof resolveSelectionToolbarPosition>[0],
      "bounds" | "selection" | "anchorLeft" | "releaseX"
    >;
    sourceAnchor: AssistantCitationSourceAnchor & { range: Range };
  } | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const hiddenThread = use(HiddenThreadContext);
  const backgroundThread = use(BackgroundThreadContext);
  const citeButtonRef = useRef<HTMLButtonElement>(null);

  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const toolbar = toolbarRef.current;
    if (!toolbar || event.isComposing || event.defaultPrevented) return;
    const citeButton = citeButtonRef.current;
    if (citeButton && !citeButton.disabled) {
      const context = getShortcutContext?.(event.target) ?? {
        editableFocus: isEditableFocused(event.target),
      };
      if (
        resolveShortcutCommand(event, keybindings, { context }) === "chat.citeSelection" &&
        // Screen readers can select reply text while focus stays in the composer.
        (!context.editableFocus ||
          (viewport !== null && captureAssistantTextSelection(viewport, view.getSelection())))
      ) {
        event.preventDefault();
        event.stopPropagation();
        citeButton.click();
        return;
      }
    }
    if (
      backgroundThread ||
      toolbar.contains(event.target as Node) ||
      event.key !== "Tab" ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const action = toolbar.querySelector<HTMLButtonElement>("button:enabled");
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action.focus({ preventScroll: true });
  });

  // oxlint-disable-next-line lathe/no-unreasoned-state-sync -- measures the toolbar DOM node and places it beside the selection before paint; its size follows the actions shown
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    const viewport = { width: view.innerWidth, height: view.innerHeight };
    // Set before measuring: a narrow timeline wraps the actions, which changes the height, and
    // an earlier position near the right edge would wrap them sooner.
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: selection.placement.bounds, viewport })}px`;
    const position = resolveSelectionToolbarPosition({
      ...selection.placement,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport,
    });
    toolbar.style.left = `${position.x}px`;
    toolbar.style.top = `${position.y}px`;
  });

  // oxlint-disable-next-line lathe/no-unreasoned-state-sync -- subscribes to document selectionchange and keydown to track text selections in the viewport
  useEffect(() => {
    if (!viewport) return;
    const clear = () => setSelection(null);
    const update = (releaseX: number | null) => {
      const nativeSelection = view.getSelection();
      const captured = captureAssistantTextSelection(viewport, nativeSelection, sourceSelector);
      const citation = captured ? toCitation(captured) : null;
      if (!captured || !citation) {
        clear();
        return;
      }
      const rect = captured.range.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      if (!isSelectionRectVisible(rect, [viewportRect])) {
        clear();
        return;
      }
      // A selection can cross blocks with different clipping ancestors.
      const common = captured.range.commonAncestorContainer;
      const walker = view.document.createTreeWalker(common, NodeFilter.SHOW_TEXT);
      let node = common.nodeType === Node.TEXT_NODE ? common : walker.nextNode();
      let visible = false;
      for (; node && !visible; node = walker.nextNode()) {
        if (!captured.range.intersectsNode(node)) continue;
        if (node.parentElement && getComputedStyle(node.parentElement).userSelect === "none")
          continue;
        const fragment = view.document.createRange();
        fragment.selectNodeContents(node);
        if (node === captured.range.startContainer) {
          fragment.setStart(node, captured.range.startOffset);
        }
        if (node === captured.range.endContainer) {
          fragment.setEnd(node, captured.range.endOffset);
        }
        if (!fragment.toString().trim()) continue;
        const lines = Array.from(fragment.getClientRects());
        if (!lines.some((line) => isSelectionRectVisible(line, [viewportRect]))) continue;
        const clips = [viewportRect, ...selectionClipRects(node.parentElement, viewport)];
        visible = lines.some((line) => isSelectionRectVisible(line, clips));
      }
      if (!visible) {
        clear();
        return;
      }
      setSelection({
        sourceAnchor: { source: captured.source, range: captured.range, viewport },
        citation,
        placement: {
          // The toolbar may cover the composer to stay below text at the end of the timeline.
          bounds: {
            left: viewportRect.left,
            top: viewportRect.top,
            right: viewportRect.right,
            bottom: view.innerHeight,
          },
          // Text scrolled out of a code block must not push the toolbar away from the rest.
          selection: intersectSelectionRects(rect, [
            viewportRect,
            ...selectionClipRects(
              common.nodeType === Node.ELEMENT_NODE ? (common as Element) : common.parentElement,
              viewport,
            ),
          ]),
          // The message's own edge, so selections without a release point share one column.
          anchorLeft: captured.source.getBoundingClientRect().left,
          releaseX,
        },
      });
    };
    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    if (!hiddenThread) view.document.addEventListener("keydown", handleKeyDown, true);
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      view.document.removeEventListener("keydown", handleKeyDown, true);
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
    };
  }, [hiddenThread, sourceSelector, toCitation, view, viewport]);

  if (!selection) return null;
  const tooLong = selection.citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
  const dismiss = () => {
    actionsRef.current?.cancel();
    setSelection(null);
  };
  const cite = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (tooLong || !onCite?.(selection.citation, withCiteClick(selection.sourceAnchor, event)))
      return false;
    view.getSelection()?.removeAllRanges();
    dismiss();
    return true;
  };
  const comment = () => {
    if (tooLong || !onComment) return;
    onComment(selection.citation, selection.sourceAnchor);
    view.getSelection()?.removeAllRanges();
    dismiss();
  };
  const askInSideChat = () => {
    if (tooLong || !onAskInSideChat?.(selection.citation)) return;
    view.getSelection()?.removeAllRanges();
    dismiss();
  };
  const messageId = isDocumentCitation(selection.citation) ? null : selection.citation.messageId;
  const readable = messageId !== null && readFromHere?.canRead(messageId) === true;
  const read = () => {
    if (messageId === null) return;
    const { range } = selection.sourceAnchor;
    readFromHere?.read(messageId, range.startContainer, range.startOffset);
    view.getSelection()?.removeAllRanges();
    dismiss();
  };
  if (!onCite && !onComment && !onAskInSideChat && !readable) return null;
  return createPortal(
    <AssistantSelectionMenu
      ref={toolbarRef}
      citeButtonRef={citeButtonRef}
      tooLong={tooLong}
      onCite={onCite && cite}
      onComment={onComment && comment}
      onAskInSideChat={onAskInSideChat && askInSideChat}
      onRead={readable ? read : undefined}
      dismiss={dismiss}
    />,
    portalContainer ?? document.body,
  );
}
