import type { ContextMenuItem, SystemBrowser } from "@lathe/contracts/ipc";
import { type M, getMessages, msg } from "gt-react";

type ExternalLinkContextMenuAction =
  | "open-in-preview"
  | "open-external"
  | "open-with"
  | `open-with:${string}`
  | "copy-link"
  | "link-to-thread"
  | "unlink-from-thread";

const OPEN_WITH_PREFIX = "open-with:";

type ExternalLinkContextMenuFailureOperation =
  | "show-link-context-menu"
  | "open-link-in-preview"
  | "open-link-external"
  | "copy-link"
  | "link-pull-request-to-thread"
  | "unlink-pull-request-from-thread";

const FAILURE_OPERATION_BY_ACTION = {
  "open-in-preview": "open-link-in-preview",
  "open-external": "open-link-external",
  "open-with": "open-link-external",
  "copy-link": "copy-link",
  "link-to-thread": "link-pull-request-to-thread",
  "unlink-from-thread": "unlink-pull-request-from-thread",
} as const satisfies Record<
  Exclude<ExternalLinkContextMenuAction, `open-with:${string}`>,
  ExternalLinkContextMenuFailureOperation
>;

const failureOperationFor = (action: ExternalLinkContextMenuAction) =>
  action.startsWith(OPEN_WITH_PREFIX)
    ? "open-link-external"
    : FAILURE_OPERATION_BY_ACTION[action as keyof typeof FAILURE_OPERATION_BY_ACTION];

const browserOrder = (a: SystemBrowser, b: SystemBrowser) =>
  Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name);

function openWithItem(
  browsers: readonly SystemBrowser[],
  m: M,
): ContextMenuItem<ExternalLinkContextMenuAction> {
  return {
    id: "open-with",
    label: m(msg("Open with")),
    children: browsers.toSorted(browserOrder).map((browser) => ({
      id: `${OPEN_WITH_PREFIX}${browser.id}`,
      label: browser.name,
      ...(browser.isDefault ? { detail: m(msg({ context: "default web browser" })`Default`) } : {}),
      ...(browser.iconImage === undefined ? {} : { iconImage: browser.iconImage }),
    })),
  };
}

function externalLinkContextMenuItems(
  options: {
    readonly canOpenInPreview: boolean;
    readonly threadLinkAction?: "link-to-thread" | "unlink-from-thread" | undefined;
    readonly browsers: readonly SystemBrowser[];
  },
  m: M,
): readonly ContextMenuItem<ExternalLinkContextMenuAction>[] {
  const items: ContextMenuItem<ExternalLinkContextMenuAction>[] = [
    ...(options.canOpenInPreview
      ? [{ id: "open-in-preview" as const, label: m(msg("Open in integrated browser")) }]
      : []),
    { id: "open-external", label: m(msg("Open in system browser")) },
    ...(options.browsers.length > 0 ? [openWithItem(options.browsers, m)] : []),
    { id: "copy-link", label: m(msg("Copy Link")) },
  ];
  if (options.threadLinkAction === undefined) return items;
  return [
    {
      id: options.threadLinkAction,
      label:
        options.threadLinkAction === "link-to-thread"
          ? m(msg("Link to thread"))
          : m(msg("Unlink from thread")),
    },
    ...items,
  ];
}

interface ShowExternalLinkContextMenuOptions {
  readonly href: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly canOpenInPreview?: boolean;
  readonly threadLinkAction?: "link-to-thread" | "unlink-from-thread" | undefined;
  readonly showContextMenu: (
    items: readonly ContextMenuItem<ExternalLinkContextMenuAction>[],
    position: { readonly x: number; readonly y: number },
  ) => Promise<ExternalLinkContextMenuAction | null>;
  readonly openInPreview: (href: string) => Promise<void>;
  /** `browserId` comes from `listBrowsers`; without it the system default browser opens. */
  readonly openExternal: (href: string, browserId?: string) => Promise<void>;
  readonly listBrowsers?: () => Promise<readonly SystemBrowser[]>;
  readonly copyLink: (href: string) => Promise<unknown>;
  readonly updateThreadLink?: (href: string, linked: boolean) => Promise<void>;
  readonly reportFailure: (
    operation: ExternalLinkContextMenuFailureOperation,
    cause: unknown,
  ) => void;
}

function resolveExternalWebLink(href: string | null | undefined): URL | null {
  if (!href) return null;
  try {
    const url = new URL(href.startsWith("//") ? `https:${href}` : href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url;
  } catch {
    return null;
  }
}

export function resolveExternalWebLinkHref(href: string | null | undefined): string | null {
  return resolveExternalWebLink(href)?.href ?? null;
}

export function resolveExternalWebLinkHost(href: string | undefined): string | null {
  return resolveExternalWebLink(href)?.hostname || null;
}

export async function showExternalLinkContextMenu({
  href,
  position,
  canOpenInPreview = true,
  threadLinkAction,
  showContextMenu,
  openInPreview,
  openExternal,
  listBrowsers,
  copyLink,
  updateThreadLink,
  reportFailure,
}: ShowExternalLinkContextMenuOptions): Promise<void> {
  const [m, browsers] = await Promise.all([
    getMessages(),
    // The menu still opens, without "Open with", when the OS lookup fails.
    Promise.resolve()
      .then(() => listBrowsers?.() ?? [])
      .catch((): readonly SystemBrowser[] => []),
  ]);
  let action: ExternalLinkContextMenuAction | null;
  try {
    action = await showContextMenu(
      externalLinkContextMenuItems({ canOpenInPreview, threadLinkAction, browsers }, m),
      position,
    );
  } catch (cause) {
    reportFailure("show-link-context-menu", cause);
    return;
  }

  try {
    if (action === "open-in-preview") {
      await openInPreview(href);
    } else if (action === "open-external") {
      await openExternal(href);
    } else if (action?.startsWith(OPEN_WITH_PREFIX)) {
      await openExternal(href, action.slice(OPEN_WITH_PREFIX.length));
    } else if (action === "copy-link") {
      await copyLink(href);
    } else if (action === "link-to-thread" || action === "unlink-from-thread") {
      await updateThreadLink?.(href, action === "link-to-thread");
    }
  } catch (cause) {
    if (action) reportFailure(failureOperationFor(action), cause);
  }
}
