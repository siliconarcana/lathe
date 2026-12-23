import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as PlatformError from "effect/PlatformError";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { InterruptiblePathChecks } from "../../process/NonBlockingSpawner.ts";

/**
 * Fails with `TimedOut` when `path` is on a network drive that is not responding, and says nothing
 * about whether it exists. Code that hands a path to anything but the `FileSystem` service asks
 * first: Node's own calls and a process's working folder are held in this process, forever.
 */
export const DriveCheck = Context.Reference<
  (path: string) => Effect.Effect<void, PlatformError.PlatformError>
>("lathe/fork/networkFiles/DriveCheck", { defaultValue: () => () => Effect.void });

/**
 * Watches for `path` being replaced when it is on a network drive, and is undefined when it is not.
 * A native watch on such a drive opens its folder in this process, forever if the drive stalls.
 */
export const DriveEntryWatch = Context.Reference<
  (path: string, onReady: () => void) => Effect.Effect<Stream.Stream<void> | undefined>
>("lathe/fork/networkFiles/DriveEntryWatch", {
  defaultValue: () => () => Effect.undefined,
});

const foldersOf = (command: ChildProcess.Command): ReadonlyArray<string> =>
  command._tag === "StandardCommand"
    ? command.options.cwd === undefined
      ? []
      : [command.options.cwd]
    : [...foldersOf(command.left), ...foldersOf(command.right)];

/** Refuses to start a process in a folder on a drive that is not responding. */
export const layerSpawner = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const checkDrive = yield* DriveCheck;
    return ChildProcessSpawner.make(
      Effect.fnUntraced(function* (command) {
        const checks = Effect.forEach(new Set(foldersOf(command)), checkDrive, { discard: true });
        yield* (yield* InterruptiblePathChecks) ? Effect.interruptible(checks) : checks;
        return yield* spawner.spawn(command);
      }),
    );
  }),
);
