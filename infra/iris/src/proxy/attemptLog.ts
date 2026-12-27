import type { UpstreamAttempt } from "@lathe/iris-contract/events";
import type { ProviderId } from "@lathe/iris-contract/status";
import { EgressTransport } from "@lathe/iris-core/egress/transport";
import { classifyQuota429 } from "@lathe/iris-core/quota";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import type { RequestLogInput } from "../do/LogStore.ts";
import {
  type AcquiredLease,
  DEFAULT_MAX_PRECOMMIT_ATTEMPTS,
  isRetryableStatus,
  type ProxyHandlerDeps,
} from "./types.ts";

// Keep attempts on the logical request so rotating accounts never increments spend counters twice.
export function makeAttemptLog(
  deps: ProxyHandlerDeps,
  context: Pick<RequestLogInput, "id" | "timestampMs" | "kind" | "identity">,
) {
  const attempts: UpstreamAttempt[] = [];
  const maxAttempts = Math.max(1, deps.maxAttempts ?? DEFAULT_MAX_PRECOMMIT_ATTEMPTS);

  const fetch = Effect.fn("IrisAttemptLog.fetch")(function* (
    lease: AcquiredLease,
    provider: ProviderId,
    model: string,
    request: Request,
  ) {
    const transport = yield* EgressTransport;
    const start = yield* Clock.currentTimeMillis;
    const result = yield* transport.fetch(provider, request).pipe(Effect.result);
    const now = yield* Clock.currentTimeMillis;
    const response = Result.isSuccess(result) ? result.success : undefined;
    const headers = response?.headers;
    const id = headers?.get("request-id") ?? headers?.get("x-request-id");
    const limit = response?.status === 429 ? classifyQuota429(response.headers, now) : undefined;
    attempts.push({
      account: lease.credential.accountName,
      accountType: lease.credential.accountType,
      provider,
      model,
      status: response?.status ?? null,
      latencyMs: Math.max(0, now - start),
      ...(id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? { requestId: id } : {}),
      ...(limit?.kind === "QuotaRejection" ? { quotaRejected: true } : {}),
      ...(limit && Number.isSafeInteger(limit.retryAfterMs) && limit.retryAfterMs > 0
        ? { retryAfterMs: limit.retryAfterMs }
        : {}),
    });
    return result;
  });

  function appendRequest(result: Omit<RequestLogInput, keyof typeof context | "attempts">) {
    const entry = {
      ...context,
      ...result,
      ...(deps.environmentId ? { environmentId: deps.environmentId } : {}),
      ...(deps.traceId ? { traceId: deps.traceId } : {}),
    };
    const last = attempts.at(-1);
    if (!last || (attempts.length === 1 && last.status !== null && last.status < 400)) {
      return deps.logRecorder.appendRequest(entry);
    }
    if (last.status === null || isRetryableStatus(last.status)) {
      attempts[attempts.length - 1] = {
        ...last,
        stop: attempts.length >= maxAttempts ? "attempt_limit" : "no_alternative",
      };
    }
    return deps.logRecorder.appendRequest({ ...entry, attempts });
  }

  const transportFailure = Effect.fn("IrisAttemptLog.transportFailure")(function* (
    lease: AcquiredLease,
    provider: ProviderId,
    model: string,
    error: string,
  ) {
    const usage = {
      provider,
      status: 502,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
    };
    const latencyMs = (yield* Clock.currentTimeMillis) - context.timestampMs;
    yield* Effect.all([
      deps.coordinator.complete({
        ...usage,
        leaseId: lease.leaseId,
        accountId: lease.credential.accountId,
        error,
      }),
      appendRequest({
        ...usage,
        model,
        latencyMs,
        account: lease.credential.accountName,
        accountType: lease.credential.accountType,
        error: "Upstream transport failed",
      }),
    ]);
  });

  return { fetch, appendRequest, transportFailure, maxAttempts };
}
