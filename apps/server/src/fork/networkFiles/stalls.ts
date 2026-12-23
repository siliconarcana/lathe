import * as Effect from "effect/Effect";
import * as PlatformError from "effect/PlatformError";

/** A network drive that is not responding, which says nothing about what is on it. */
export const isStalled = (error: unknown): error is PlatformError.PlatformError =>
  error instanceof PlatformError.PlatformError && error.reason._tag === "TimedOut";

/** `Effect.orElseSucceed` for a look at the disk, except that a stall is not taken for an answer. */
export const orElseUnlessStalled =
  <B>(fallback: () => B) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | B, PlatformError.PlatformError, R> =>
    Effect.matchEffect(effect, {
      onFailure: (error) =>
        isStalled(error) ? Effect.fail(error) : Effect.succeed<A | B>(fallback()),
      onSuccess: (value) => Effect.succeed<A | B>(value),
    });
