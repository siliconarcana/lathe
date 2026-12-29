/**
 * Fork: readouts. Hands command starts, ends and output from the provider event pump to listeners
 * built above the orchestration runtime, which the pump cannot depend on directly.
 */
import type { ThreadId, TurnItemId } from "@lathe/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

interface CommandTarget {
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
}

export type CommandActivityEvent =
  | (CommandTarget & { readonly kind: "command"; readonly input: string; readonly active: boolean })
  | (CommandTarget & { readonly kind: "output"; readonly chunk: string });

type Listener = (event: CommandActivityEvent) => Effect.Effect<void>;

export interface CommandActivityShape {
  /** Runs every listener in turn; with none, does nothing. */
  readonly publish: (event: CommandActivityEvent) => Effect.Effect<void>;
  /** Receives every later event until the scope closes. */
  readonly listen: (listener: Listener) => Effect.Effect<void, never, Scope.Scope>;
}

export class CommandActivity extends Context.Service<CommandActivity, CommandActivityShape>()(
  "lathe/fork/readout/CommandActivity",
) {}

export const layer = Layer.sync(CommandActivity, () => {
  const listeners = new Set<Listener>();
  return CommandActivity.of({
    publish: Effect.fn("CommandActivity.publish")(function* (event) {
      for (const listener of listeners) yield* listener(event);
    }),
    listen: Effect.fn("CommandActivity.listen")(function* (listener) {
      yield* Effect.acquireRelease(
        Effect.sync(() => listeners.add(listener)),
        () => Effect.sync(() => listeners.delete(listener)),
      );
    }),
  });
});
