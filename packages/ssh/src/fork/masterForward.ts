/**
 * Fork: the tunnel's forward rides the target's owned master (`ssh -O forward`), so a
 * connect signs in once. The handle ends with the master and `kill` cancels only the forward.
 */
import type { DesktopSshEnvironmentTarget } from "@lathe/contracts/ipc";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { runSshCommand } from "../command.ts";
import { SshOutputObserver } from "../output.ts";
import type { SshCommandError, SshInvalidTargetError } from "../errors.ts";

/** A target's owned master: its socket, and its ssh process. */
export interface MasterLease {
  readonly socketPath: string;
  readonly process: ChildProcessSpawner.ChildProcessHandle;
}

type ControlContext = ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path;

/** The longest `-O forward` or `-O cancel` may take. Both only ask the local master. */
const CONTROL_TIMEOUT_MS = 10_000;

/** What a killed direct tunnel's ssh reports, so a cancelled forward looks the same. */
const CANCELLED_EXIT_CODE = ChildProcessSpawner.ExitCode(143);

/** The handles of forwards that ride a master. */
const riding = new WeakSet<ChildProcessSpawner.ChildProcessHandle>();

const control = (
  target: DesktopSshEnvironmentTarget,
  master: MasterLease,
  operation: "forward" | "cancel",
  forward: string,
) =>
  runSshCommand(target, {
    multiplex: { mode: "client", socketPath: master.socketPath },
    preHostArgs: ["-O", operation, "-L", forward],
    batchMode: "yes",
    timeoutMs: CONTROL_TIMEOUT_MS,
    purpose: `control-${operation}`,
  });

/**
 * Adds `forward` (`localPort:host:port`) to the target's master and returns a
 * handle that lives as long as that forward. Without a master it runs `direct`,
 * the upstream tunnel, unchanged.
 */
export const forwardOr = <E, R>(
  input: {
    readonly master: MasterLease | null | undefined;
    readonly target: DesktopSshEnvironmentTarget;
    readonly forward: string;
    /** Closing it cancels the forward, as it kills the direct tunnel's ssh. */
    readonly scope?: Scope.Scope;
  },
  direct: Effect.Effect<ChildProcessSpawner.ChildProcessHandle, E, R>,
): Effect.Effect<
  ChildProcessSpawner.ChildProcessHandle,
  E | SshCommandError | SshInvalidTargetError,
  R | ControlContext
> => {
  const { master, target, forward, scope } = input;
  return master ? openForward(target, master, forward, scope) : direct;
};

const openForward = Effect.fn("ssh/fork.masterForward.open")(function* (
  target: DesktopSshEnvironmentTarget,
  master: MasterLease,
  forward: string,
  scope: Scope.Scope | undefined,
): Effect.fn.Return<
  ChildProcessSpawner.ChildProcessHandle,
  SshCommandError | SshInvalidTargetError,
  ControlContext
> {
  // Each step goes to the connection's SSH output as well as the log, as the
  // direct tunnel's own ssh output does.
  const observer = yield* SshOutputObserver;
  const report = (text: string) =>
    observer({ source: "tunnel", stream: "stderr", text: `${text}\n` });
  const separator = forward.indexOf(":");
  const localPort = forward.slice(0, separator);
  const destination = forward.slice(separator + 1);
  const fields = {
    alias: target.alias,
    hostname: target.hostname,
    forward,
    masterPid: master.process.pid,
    socketPath: master.socketPath,
  };
  yield* control(target, master, "forward", forward);
  yield* Effect.logInfo("ssh.tunnel.masterForward.opened", fields);
  yield* report(
    `Forwarding local port ${localPort} to ${destination} through the control master (pid ${master.process.pid})`,
  );
  // Captured now, because a tunnel is killed from finalizers that lack them.
  const services = yield* Effect.context<ControlContext>();
  const cancelled = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
  const exitCode = Effect.raceFirst(master.process.exitCode, Deferred.await(cancelled));
  const isRunning = Effect.gen(function* () {
    if (yield* Deferred.isDone(cancelled)) return false;
    return yield* master.process.isRunning;
  });
  const cancel = Effect.gen(function* () {
    // Only the first kill cancels.
    if (!(yield* Deferred.succeed(cancelled, CANCELLED_EXIT_CODE))) return;
    // A master that has gone took the forward with it.
    if (!(yield* master.process.isRunning.pipe(Effect.orElseSucceed(() => false)))) return;
    yield* control(target, master, "cancel", forward).pipe(
      Effect.andThen(
        Effect.logInfo("ssh.tunnel.masterForward.cancelled", fields).pipe(
          Effect.andThen(
            report(`Cancelled the forward on local port ${localPort}; the control master stays up`),
          ),
        ),
      ),
      Effect.tapError((cause) =>
        Effect.logWarning("ssh.tunnel.masterForward.cancelFailed", { ...fields, cause }).pipe(
          Effect.andThen(
            report(`Could not cancel the forward on local port ${localPort}: ${cause.message}`),
          ),
        ),
      ),
      Effect.ignore,
      Effect.provide(services),
    );
  });
  // The forward goes with its master, which the direct tunnel's exit used to say.
  const masterExited = master.process.exitCode.pipe(
    Effect.flatMap((code) =>
      Effect.gen(function* () {
        if (yield* Deferred.isDone(cancelled)) return;
        yield* Effect.logWarning("ssh.tunnel.masterForward.masterExited", {
          ...fields,
          exitCode: code,
        });
        yield* report(
          `The control master ended (exit ${code}), so the forward on local port ${localPort} closed`,
        );
      }),
    ),
    Effect.ignore,
  );
  const handle = ChildProcessSpawner.makeHandle({
    pid: master.process.pid,
    exitCode,
    exitStatus: Effect.map(exitCode, (code) => ({ _tag: "Exited", code })),
    isRunning,
    kill: () => cancel,
    stdin: Sink.drain,
    stdout: Stream.empty,
    stderr: Stream.empty,
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });
  if (scope !== undefined) {
    yield* Scope.addFinalizer(scope, cancel);
    yield* Effect.forkIn(masterExited, scope);
  }
  riding.add(handle);
  return handle;
});

/**
 * Runs `checkMaster` only for a tunnel that rides a master. Checking the master before the
 * tunnel is judged means a master that must be replaced takes its forward along, so the
 * tunnel is rebuilt instead of handed back dead.
 */
export const whenRidingMaster = <E, R>(
  tunnel: ChildProcessSpawner.ChildProcessHandle,
  checkMaster: Effect.Effect<void, E, R>,
): Effect.Effect<void, E, R> => (riding.has(tunnel) ? checkMaster : Effect.void);
