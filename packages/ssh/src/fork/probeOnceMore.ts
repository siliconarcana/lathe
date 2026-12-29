/**
 * Fork: a master whose health probe fails, but whose ssh still runs, is probed
 * once more with longer before it is replaced. Through a ProxyCommand a healthy
 * connection can answer after the first probe's limit, and a replacement signs
 * in again, which is another Touch ID with a Secure Enclave key.
 */
import type { DesktopSshEnvironmentTarget } from "@lathe/contracts";
import * as Effect from "effect/Effect";
import type { ChildProcessSpawner } from "effect/process";

/** The second probe's limit. A connection that misses this one too is replaced. */
export const SECOND_PROBE_TIMEOUT_MS = 15_000;

/**
 * Runs `probe` with its own limit, and once more with `SECOND_PROBE_TIMEOUT_MS`
 * if it failed while the master is still running.
 */
export const passes = Effect.fnUntraced(function* <E, R>(
  master: { readonly process: Pick<ChildProcessSpawner.ChildProcessHandle, "isRunning"> },
  target: DesktopSshEnvironmentTarget,
  probe: (timeoutMs?: number) => Effect.Effect<boolean, E, R>,
) {
  if (yield* probe()) {
    return true;
  }
  const running = yield* master.process.isRunning.pipe(Effect.orElseSucceed(() => false));
  if (!running) {
    return false;
  }
  yield* Effect.logWarning("ssh.controlMaster.probe.again", {
    alias: target.alias,
    hostname: target.hostname,
    timeoutMs: SECOND_PROBE_TIMEOUT_MS,
  });
  return yield* probe(SECOND_PROBE_TIMEOUT_MS);
});
