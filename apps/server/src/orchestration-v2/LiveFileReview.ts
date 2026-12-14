import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2ThreadProjection,
  RuntimeRequestId,
  ThreadId,
} from "@lathe/contracts";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";

// Keep unapproved source out of stored events, snapshots and logs. Only the provider
// waiting for this exact request can make the proposal available, for its lifetime.
interface Proposal {
  readonly request: OrchestrationV2RuntimeRequest;
  readonly threadId: ThreadId;
  readonly prompt: string;
  readonly patch: string;
  readonly current: () => boolean;
}
const proposals = new Map<RuntimeRequestId, Proposal & { digest: string }>();

export const registerFileReview = Effect.fn("LiveFileReview.register")(function* (
  proposal: Proposal,
  crypto: Digest.Digest["Service"],
) {
  const { request, prompt, patch } = proposal;
  const bytes = new TextEncoder().encode([proposal.threadId, request.id, prompt, patch].join("\0"));
  const digest = Hex.encode(yield* crypto.digest(Digest.sha256, bytes));
  const entry = { ...proposal, digest };
  yield* Effect.acquireRelease(
    Effect.sync(() => proposals.set(request.id, entry)),
    () =>
      Effect.sync(() => {
        if (proposals.get(request.id) === entry) proposals.delete(request.id);
      }),
  );
});

export function pendingFile(
  records: Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "turnItems">,
) {
  const request = records.runtimeRequests.find(
    (r) => r.status === "pending" && r.kind === "file-change",
  );
  if (
    !request ||
    request.responseCapability.type !== "live" ||
    request.nativeRequestRef?.driver !== "codex" ||
    request.nativeRequestRef.strength !== "strong"
  )
    return;
  const entry = proposals.get(request.id);
  if (
    !entry ||
    !entry.current() ||
    entry.request.nodeId !== request.nodeId ||
    entry.request.providerTurnId !== request.providerTurnId ||
    entry.request.nativeRequestRef?.nativeId !== request.nativeRequestRef.nativeId ||
    entry.request.responseCapability.type !== "live" ||
    entry.request.responseCapability.providerSessionId !==
      request.responseCapability.providerSessionId
  )
    return;
  const item = records.turnItems.findLast(
    (i) => i.type === "approval_request" && i.requestId === request.id,
  );
  if (
    item?.type !== "approval_request" ||
    item.requestKind !== "file-change" ||
    item.status !== "waiting" ||
    item.threadId !== entry.threadId ||
    item.nodeId !== request.nodeId ||
    item.providerTurnId !== request.providerTurnId ||
    item.nativeItemRef?.nativeId !== request.nativeRequestRef.nativeId ||
    item.fullAccessOverride ||
    item.pushHooks ||
    item.options ||
    item.appName ||
    item.prompt !== entry.prompt
  )
    return;
  return {
    requestId: request.id,
    prompt: entry.prompt,
    patch: entry.patch,
    digest: entry.digest,
    reason: item.reason ?? null,
  };
}
