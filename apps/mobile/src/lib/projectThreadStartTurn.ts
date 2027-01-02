import { CommandId, MessageId, ThreadId, type ProjectId } from "@lathe/contracts/baseSchemas";
import type { ChatAttachment } from "@lathe/contracts/chatAttachment";
import type { OrchestrationMessageContext } from "@lathe/contracts/composerContext";
import type { ModelSelection } from "@lathe/contracts/modelSelection";
import type { ThreadGroup } from "@lathe/contracts/orchestrationV2";
import type { ProviderInteractionMode, RuntimeMode } from "@lathe/contracts/providerPolicy";
import { deriveThreadTitleSeed, threadTitleTextFromPrompt } from "@lathe/client-runtime/operations";
import { splitsSurrogatePair } from "@lathe/shared/assistantCitations";
import { graphemeCutIndex, trimCutPrefix } from "@lathe/shared/String";
import { mSource, msg, plural, part } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
import type { UploadedMobileAttachment } from "./attachmentUpload";

export interface ProjectThreadStartTurnSpec {
  readonly projectId: ProjectId;
  readonly projectCwd: string;
  readonly threadId: string;
  readonly commandId: string;
  readonly messageId: string;
  readonly createdAt: string;
  readonly text: string;
  readonly titleText?: string;
  readonly context?: OrchestrationMessageContext;
  readonly uploadedAttachments: ReadonlyArray<UploadedMobileAttachment | ChatAttachment>;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly workspaceMode: "local" | "worktree";
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly startFromOrigin: boolean;
  /** Tracked repositories a new worktree takes, by path; absent leaves the choice to the server. */
  readonly worktreeRepositories?: ReadonlyArray<string>;
  /** The thread this one continues, recorded on the created thread. */
  readonly continuedFromThreadId?: ThreadId | undefined;
  /** The group the new thread starts in. */
  readonly group?: ThreadGroup;
}

export function buildProjectThreadStartTurnInput(
  spec: ProjectThreadStartTurnSpec,
  resolve: MessageResolver = mSource,
) {
  // The link rides only while the message still carries the source's chip, so
  // removing the chip also drops the new agent's read grant.
  const continuationSource = spec.continuedFromThreadId
    ? spec.context?.records.flatMap((record) =>
        !("payload" in record) &&
        record.kind === "thread" &&
        record.threadId === spec.continuedFromThreadId
          ? [record]
          : [],
      )[0]
    : undefined;
  const title = deriveThreadTitleSeed(
    {
      text: continuationSource
        ? resolve(msg`Continue: ${{ title: continuationSource.title }}`)
        : (spec.titleText ?? spec.text),
      attachments: spec.uploadedAttachments,
    },
    resolve,
  );
  const isWorktree = spec.workspaceMode === "worktree";
  return {
    commandId: CommandId.make(spec.commandId),
    creationSource: "mobile" as const,
    threadId: ThreadId.make(spec.threadId),
    message: {
      messageId: MessageId.make(spec.messageId),
      role: "user" as const,
      text: spec.text,
      ...(spec.context ? { context: spec.context } : {}),
      attachments: spec.uploadedAttachments,
    },
    modelSelection: spec.modelSelection,
    titleSeed: title,
    runtimeMode: spec.runtimeMode,
    interactionMode: spec.interactionMode,
    bootstrap: {
      createThread: {
        projectId: spec.projectId,
        title,
        modelSelection: spec.modelSelection,
        runtimeMode: spec.runtimeMode,
        interactionMode: spec.interactionMode,
        branch: spec.branch,
        worktreePath: isWorktree ? null : spec.worktreePath,
        createdAt: spec.createdAt,
        ...(continuationSource ? { continuedFromThreadId: spec.continuedFromThreadId } : {}),
        ...(spec.group ? { group: spec.group } : {}),
      },
      ...(isWorktree
        ? {
            prepareWorktree: {
              projectCwd: spec.projectCwd,
              // The launch needs a base ref; the server ignores it for a plain project folder.
              baseBranch: spec.branch ?? "HEAD",
              ...(spec.startFromOrigin ? { startFromOrigin: true } : {}),
              ...(spec.worktreeRepositories === undefined
                ? {}
                : { repositories: spec.worktreeRepositories.map((path) => ({ path })) }),
            },
            runSetupScript: true,
          }
        : {}),
    },
    createdAt: spec.createdAt,
  };
}

export function deriveThreadTitleFromPrompt(
  value: string,
  resolve: MessageResolver = mSource,
): string {
  const title = threadTitleTextFromPrompt(value, resolve) || resolve(msg("New thread"));
  if (title.length <= 72) return title;
  const characters = Array.from(title.slice(0, 71));
  const cut = Array.from(title.slice(0, splitsSurrogatePair(title, 69) ? 68 : 69)).length;
  const end = graphemeCutIndex(characters, cut);
  return `${trimCutPrefix(characters.slice(0, end).join(""), characters[end] ?? "")}...`;
}

/** Titles a new task the server has not created yet; one with only attachments shows their count. */
export function deriveUnsentThreadTitle(
  input: { readonly text: string; readonly attachments: ReadonlyArray<unknown> },
  resolve: MessageResolver = mSource,
): string {
  if (input.text.trim().length > 0 || input.attachments.length === 0) {
    return deriveThreadTitleFromPrompt(input.text, resolve);
  }
  return resolve(
    msg`${plural(
      { count: input.attachments.length },
      {
        one: part`${{ count: input.attachments.length }} attachment`,
        other: part`${{ count: input.attachments.length }} attachments`,
      },
    )}`,
  );
}
