/** A Connect application can only address its own cases, never arbitrary Lathe thread IDs. */
import {
  type ChatImageAttachment,
  CONNECT_CONVERSATION_PATH,
  CONNECT_MAX_IMAGE_BYTES,
  ConnectAppKey,
  ConnectAppRequest,
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@lathe/contracts";
import { hostedThreadLink } from "@lathe/shared/threadLinks";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import {
  chatAttachmentStableKey,
  createDeterministicAttachmentId,
  resolveAttachmentPath,
} from "../../attachmentStore.ts";
import { matchesImageSignature } from "../../guest/guestAttachments.ts";
import { pendingFile } from "../../orchestration-v2/LiveFileReview.ts";
import { interaction, transcript, answerFor, heldRunFor, reviewKind } from "./conversation.ts";
import * as Hex from "effect/encoding/Hex";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import { base64UrlEncode, timingSafeEqualBase64Url } from "../../auth/utils.ts";
import { ServerConfig } from "../../config.ts";
import { ServerEnvironmentIdentity } from "../../environment/ServerEnvironment.ts";
import { ThreadLaunchService } from "../../orchestration-v2/ThreadLaunchService.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";

const Grant = Schema.Struct({
  app: ConnectAppKey,
  casePrefix: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_.-]{1,64}:$/)),
  tokenHash: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{43}$/)),
  projectId: ProjectId,
  instanceId: ProviderInstanceId,
  model: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  baseRef: Schema.NonEmptyString,
  permissions: Schema.Array(
    Schema.Literals(["observe", "launch", "interact", "approve-command", "approve-file-change"]),
  ),
});
const grantsFromJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Union([Grant, Schema.NonEmptyArray(Grant)])),
);
const decode = Schema.decodeUnknownEffect(ConnectAppRequest);
const response = (status: number, body: unknown = {}) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

const encodeId = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

const handle = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Reload even for reads so revoking one grant takes effect on the next request.
  const entry = yield* fs
    .readFileString(path.join(config.baseDir, "connect-app.json"))
    .pipe(Effect.option, Effect.map(Option.flatMap(grantsFromJson)));
  if (Option.isNone(entry)) return response(404);
  const grants = "app" in entry.value ? [entry.value] : entry.value;
  // A credential selects exactly one grant. Two grants must never address the same cases.
  const tokens = new Set(grants.map((g) => g.tokenHash));
  const cases = new Set(grants.map((g) => [g.app, g.projectId, g.casePrefix].join("|")));
  if (tokens.size !== grants.length || cases.size !== grants.length) return response(404);
  const digest = yield* Digest.Digest;
  const hash = (data: string) => digest.digest(Digest.sha256, new TextEncoder().encode(data));
  const token = request.headers.authorization?.match(/^Bearer ([a-zA-Z0-9_-]{43,128})$/)?.[1];
  if (!token) return response(401);
  const tokenHash = base64UrlEncode(yield* hash(token));
  const grant = grants.find((g) => timingSafeEqualBase64Url(tokenHash, g.tokenHash));
  if (!grant) return response(401);
  const body = yield* request.json.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(3 * 1024 * 1024)),
    Effect.flatMap(decode),
    Effect.option,
  );
  if (Option.isNone(body)) return response(400);
  const { key, command } = body.value;
  const inScope = (value: string) =>
    value.startsWith(grant.casePrefix) && value.length > grant.casePrefix.length;
  if (!inScope(key)) return response(403);
  const allows = (scope: (typeof grant.permissions)[number]) => grant.permissions.includes(scope);
  const reviewCommands =
    body.value.reviewCommands === true && allows("interact") && allows("approve-command");
  const reviewFiles =
    body.value.reviewFiles === true && allows("interact") && allows("approve-file-change");
  const writing =
    command.kind === "message" ||
    command.kind === "answer" ||
    command.kind === "command" ||
    command.kind === "file-change" ||
    command.kind === "queue";
  if (
    ((command.kind === "command" || command.kind === "queue") && !reviewCommands) ||
    (command.kind === "file-change" && !reviewFiles) ||
    (command.kind === "reviews" && !reviewCommands && !reviewFiles) ||
    (writing && !allows("interact")) ||
    !allows("observe") ||
    (command.kind === "launch" && !allows("launch"))
  )
    return response(403);
  if (
    command.kind !== "observe" &&
    command.kind !== "reviews" &&
    (body.value.target?.instanceId !== grant.instanceId || body.value.target.model !== grant.model)
  )
    return response(409);
  const threads = yield* ThreadManagementService;
  const environmentId = yield* (yield* ServerEnvironmentIdentity).getEnvironmentId;
  const projectId = grant.projectId;
  const modelSelection = { instanceId: grant.instanceId, model: grant.model };
  const caseId = Effect.fn("ConnectApps.caseId")(function* (caseKey: string) {
    return ThreadId.make(
      "app-" + Hex.encode(yield* hash(yield* encodeId([grant.app, projectId, caseKey]))),
    );
  });
  if (command.kind === "reviews") {
    if (!command.keys.every(inScope)) return response(403);
    const cases = new Map(
      yield* Effect.forEach(command.keys, (caseKey) =>
        Effect.map(caseId(caseKey), (id) => [id, caseKey] as const),
      ),
    );
    const { threads: shells } = yield* threads.getShellSnapshot({
      projectId,
      location: "active",
      threadIds: [...cases.keys()],
    });
    const reviews = [];
    for (const shell of shells) {
      const caseKey = cases.get(shell.id);
      if (
        !caseKey ||
        !shell.pendingRuntimeRequest ||
        shell.projectId !== projectId ||
        shell.archivedAt !== null ||
        shell.deletedAt !== null ||
        shell.createdBy !== "user" ||
        shell.creationSource !== "server"
      )
        continue;
      const records = yield* threads.getThreadRecords(shell.id, ["runtimeRequests", "turnItems"], {
        runtimeRequestStatuses: ["pending"],
        turnItemTypes: ["approval_request"],
        turnItemStatuses: ["waiting"],
      });
      const kind = reviewKind(records, reviewCommands);
      if (!kind) continue;
      const locked =
        shell.runtimeMode !== "approval-required" ||
        shell.modelSelection.instanceId !== grant.instanceId ||
        shell.modelSelection.model !== grant.model;
      reviews.push({
        key: caseKey,
        kind: locked ? "host" : kind,
        ...(!locked && kind === "file-change" && reviewFiles && pendingFile(records)
          ? { canReviewFiles: true }
          : {}),
        url: hostedThreadLink({ environmentId, threadId: shell.id }),
      });
    }
    return response(200, { reviews });
  }
  const threadId = yield* caseId(key);
  const id = threadId;
  let shell = yield* threads.getThreadShell(threadId);
  if (shell === null && command.kind === "launch") {
    const launches = yield* ThreadLaunchService;
    const attachments: ChatImageAttachment[] = [];
    if (command.image) {
      const bytes = Base64.decode(command.image.data);
      const { mimeType } = command.image;
      if (
        Result.isFailure(bytes) ||
        bytes.success.length > CONNECT_MAX_IMAGE_BYTES ||
        !matchesImageSignature(mimeType, bytes.success)
      )
        return response(400);
      const attachmentId = createDeterministicAttachmentId(
        threadId,
        chatAttachmentStableKey(id, 0, bytes.success),
      );
      if (!attachmentId) return response(400);
      const attachment: ChatImageAttachment = {
        type: "image",
        id: attachmentId,
        name: mimeType === "image/png" ? "feedback.png" : "feedback.jpg",
        mimeType,
        sizeBytes: bytes.success.length,
      };
      const destination = resolveAttachmentPath({
        attachmentsDir: config.attachmentsDir,
        attachment,
      });
      if (!destination) return response(400);
      yield* fs.makeDirectory(path.dirname(destination), { recursive: true });
      yield* fs.writeFile(destination, bytes.success);
      attachments.push(attachment);
    }
    yield* launches.launch({
      commandId: CommandId.make(id),
      threadId,
      projectId,
      title: command.title,
      titleRenamed: true,
      modelSelection,
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: {
        type: "worktree",
        branch: "connect-" + id.slice(4, 20),
        baseRef: grant.baseRef,
        startFromOrigin: true,
      },
      initialMessage: { messageId: MessageId.make(id), text: command.text, attachments },
      createdBy: "user",
      creationSource: "server",
    });
    shell = yield* threads.getThreadShell(threadId);
    if (shell === null) return response(503);
  }
  const app = {
    ...modelSelection,
    permissions: grant.permissions.filter(
      (p) =>
        (p !== "approve-command" || reviewCommands) && (p !== "approve-file-change" || reviewFiles),
    ),
  };
  if (shell === null && writing) return response(409);
  if (shell === null) return response(200, { ...app, conversation: null });
  if (
    shell.projectId !== projectId ||
    shell.deletedAt !== null ||
    shell.creationSource !== "server" ||
    shell.createdBy !== "user"
  )
    return response(403);
  let delivery: string | null = null;
  let deliveryMessageId: string | undefined;
  const locked =
    shell.archivedAt !== null ||
    shell.runtimeMode !== "approval-required" ||
    shell.modelSelection.instanceId !== grant.instanceId ||
    shell.modelSelection.model !== grant.model;
  if (writing) {
    if (locked) return response(403);
    const action = Hex.encode(
      yield* hash(
        yield* encodeId(
          command.kind === "file-change"
            ? [id, command.kind, command.requestId, command.decision, command.digest]
            : command.kind === "command"
              ? [id, command.kind, command.requestId, command.decision]
              : command.kind === "queue"
                ? [id, command.kind, command.messageId, command.decision, command.text]
                : [id, command.kind, command.id],
        ),
      ),
    );
    const commandId = CommandId.make(action);
    if (command.kind === "message") {
      if (
        command.mode === "steer" &&
        !interaction((yield* threads.getThreadSnapshot(threadId)).projection).canSteer
      )
        return response(409);
      const sent = yield* threads
        .sendToThread({
          projectId,
          threadId,
          commandId,
          messageId: MessageId.make(action),
          mode: command.mode,
          text: command.text,
          attachments: [],
          modelSelection,
          createdBy: "user",
          creationSource: "server",
        })
        .pipe(Effect.option);
      if (Option.isNone(sent)) return response(409);
      delivery = sent.value.delivery;
      deliveryMessageId = sent.value.message.id;
    } else if (command.kind === "queue") {
      const current = (yield* threads.getThreadSnapshot(threadId)).projection;
      const run = heldRunFor(current, command.messageId, command.text);
      if (!run) return response(409);
      const accepted = yield* threads
        .dispatch({
          type: command.decision === "start" ? "queued-run.start" : "queued-run.cancel",
          threadId,
          commandId,
          runId: run.id,
          onlyIfHeld: {
            id: run.userMessageId,
            text: command.text,
            modelSelection,
            runtimeMode: "approval-required",
          },
        })
        .pipe(Effect.option);
      if (Option.isNone(accepted)) return response(409);
      delivery = command.decision === "start" ? "released" : "removed";
    } else {
      const current = (yield* threads.getThreadSnapshot(threadId)).projection;
      const file = command.kind === "file-change" ? pendingFile(current) : undefined;
      if (command.kind === "file-change" && file?.digest !== command.digest) return response(409);
      const approval =
        command.kind === "command" ? interaction(current, reviewCommands).commandApproval : file;
      const answer =
        command.kind === "answer"
          ? answerFor(current, command.requestId, command.text)
          : approval && approval.requestId === command.requestId
            ? { requestId: approval.requestId, decision: command.decision }
            : null;
      if (!answer) return response(409);
      const accepted = yield* threads
        .dispatch({
          type: "runtime-request.respond",
          ...(file ? { onlyIfFileReview: { ...modelSelection, digest: file.digest } } : {}),
          threadId,
          commandId,
          ...answer,
        })
        .pipe(Effect.option);
      if (Option.isNone(accepted)) return response(409);
      delivery =
        command.kind === "answer"
          ? "answered"
          : command.decision === "accept"
            ? "approved"
            : "denied";
    }
    const updated = yield* threads.getThreadShell(threadId);
    if (!updated || updated.deletedAt !== null) return response(409);
    shell = updated;
  }
  const { projection, snapshotSequence } = yield* threads.getThreadSnapshot(threadId);
  return response(200, {
    ...app,
    delivery,
    deliveryMessageId,
    conversation: {
      ...interaction(projection, reviewCommands && !locked, reviewFiles && !locked),
      locked,
      ...transcript(projection, reviewCommands && !locked),
      url: hostedThreadLink({ environmentId, threadId }),
      sequence: snapshotSequence,
      status: shell.status,
      reviews: (shell.pullRequests ?? []).map((p) => p.url),
    },
  });
});

export const layer = HttpRouter.add(
  "POST",
  CONNECT_CONVERSATION_PATH,
  handle.pipe(Effect.orElseSucceed(() => response(503))),
);
