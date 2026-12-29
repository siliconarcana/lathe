import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { SshCommandError } from "../errors.ts";
import { SshOutputObserver, type SshOutputChunk } from "../output.ts";
import * as MasterForward from "./masterForward.ts";

const encoder = new TextEncoder();
const isSshCommandError = Schema.is(SshCommandError);
const target = { alias: "devbox", hostname: "devbox", username: null, port: null };
const SOCKET = "/tmp/lathe-ssh/devbox.sock";
const FORWARD = "41773:127.0.0.1:4773";

const exitedProcess = (exitCode: number, stderr = "") =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(200),
    stdout: Stream.empty,
    stderr: stderr.length === 0 ? Stream.empty : Stream.make(encoder.encode(stderr)),
    all: Stream.empty,
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exitCode)),
    exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(exitCode) }),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });

/** A master's ssh process, which the test ends by completing `exited`. */
const makeMaster = Effect.gen(function* () {
  const exited = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
  let kills = 0;
  const process = ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(300),
    stdout: Stream.empty,
    stderr: Stream.empty,
    all: Stream.empty,
    exitCode: Deferred.await(exited),
    exitStatus: Effect.map(Deferred.await(exited), (code) => ({ _tag: "Exited", code })),
    isRunning: Effect.map(Deferred.isDone(exited), (done) => !done),
    kill: () => Effect.sync(() => void (kills += 1)),
    stdin: Sink.drain,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });
  return {
    lease: { socketPath: SOCKET, process } satisfies MasterForward.MasterLease,
    exit: Deferred.succeed(exited, ChildProcessSpawner.ExitCode(255)).pipe(Effect.asVoid),
    kills: () => kills,
  };
});

/** Records every ssh it is asked to run, and answers `-O forward` as told. */
const makeSpawner = (forward: { readonly exitCode: number; readonly stderr?: string }) => {
  const spawned: Array<ReadonlyArray<string>> = [];
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.sync(() => {
      const args = command._tag === "StandardCommand" ? command.args.map(String) : [];
      spawned.push(args);
      return args.includes("forward")
        ? exitedProcess(forward.exitCode, forward.stderr ?? "")
        : exitedProcess(0);
    }),
  );
  const layer = Layer.mergeAll(
    NodeServices.layer,
    Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
  );
  const control = (operation: string) =>
    spawned.filter((args) => args[args.indexOf("-O") + 1] === operation);
  return { spawned, layer, control };
};

const notADirectTunnel = Effect.die("the forward must not start a tunnel of its own");

describe("a forward that rides the target's master", () => {
  it.effect("adds the forward to the master instead of connecting again", () => {
    const ssh = makeSpawner({ exitCode: 0 });
    return Effect.gen(function* () {
      const master = yield* makeMaster;
      const handle = yield* MasterForward.forwardOr(
        { master: master.lease, target, forward: FORWARD },
        notADirectTunnel,
      );

      const [forward] = ssh.control("forward");
      assert.isDefined(forward);
      assert.includeMembers([...(forward ?? [])], ["-O", "forward", "-L", FORWARD]);
      assert.includeMembers(
        [...(forward ?? [])],
        [`ControlPath=${SOCKET}`, "ControlMaster=no", "BatchMode=yes"],
      );
      assert.lengthOf(ssh.spawned, 1);
      assert.isTrue(yield* handle.isRunning);
      assert.equal(handle.pid, master.lease.process.pid);
    }).pipe(Effect.provide(ssh.layer));
  });

  it.effect("ends when the master ends, so its exit still means gone", () => {
    const ssh = makeSpawner({ exitCode: 0 });
    return Effect.gen(function* () {
      const master = yield* makeMaster;
      const handle = yield* MasterForward.forwardOr(
        { master: master.lease, target, forward: FORWARD },
        notADirectTunnel,
      );
      const exitCode = yield* Effect.forkChild(handle.exitCode);

      yield* master.exit;

      assert.equal(yield* Fiber.join(exitCode), ChildProcessSpawner.ExitCode(255));
      assert.isFalse(yield* handle.isRunning);
    }).pipe(Effect.provide(ssh.layer));
  });

  it.effect("cancels only its own forward when killed, and leaves the master running", () => {
    const ssh = makeSpawner({ exitCode: 0 });
    return Effect.gen(function* () {
      const master = yield* makeMaster;
      const handle = yield* MasterForward.forwardOr(
        { master: master.lease, target, forward: FORWARD },
        notADirectTunnel,
      );

      yield* handle.kill({ killSignal: "SIGTERM" });
      yield* handle.kill({ killSignal: "SIGTERM" });

      const cancels = ssh.control("cancel");
      assert.lengthOf(cancels, 1);
      assert.includeMembers([...(cancels[0] ?? [])], ["-O", "cancel", "-L", FORWARD]);
      assert.includeMembers([...(cancels[0] ?? [])], [`ControlPath=${SOCKET}`]);
      assert.equal(master.kills(), 0);
      assert.isTrue(yield* master.lease.process.isRunning);
      assert.isFalse(yield* handle.isRunning);
      assert.equal(yield* handle.exitCode, ChildProcessSpawner.ExitCode(143));
    }).pipe(Effect.provide(ssh.layer));
  });

  it.effect(
    "cancels its forward when the tunnel's scope closes, as the direct tunnel is killed",
    () => {
      const ssh = makeSpawner({ exitCode: 0 });
      return Effect.gen(function* () {
        const master = yield* makeMaster;
        const scope = yield* Scope.make("sequential");
        yield* MasterForward.forwardOr(
          { master: master.lease, target, forward: FORWARD, scope },
          notADirectTunnel,
        );

        yield* Scope.close(scope, Exit.void);

        assert.lengthOf(ssh.control("cancel"), 1);
        assert.equal(master.kills(), 0);
      }).pipe(Effect.provide(ssh.layer));
    },
  );

  it.effect("reports each step of the forward to the connection's output and log", () => {
    const ssh = makeSpawner({ exitCode: 0 });
    const output: Array<SshOutputChunk> = [];
    const logs: Array<string> = [];
    const logger = Logger.make(({ message }) => {
      logs.push(String(Array.isArray(message) ? message[0] : message));
    });
    return Effect.gen(function* () {
      const master = yield* makeMaster;
      const scope = yield* Scope.make("sequential");
      yield* MasterForward.forwardOr(
        { master: master.lease, target, forward: FORWARD, scope },
        notADirectTunnel,
      );
      yield* master.exit;
      for (let turn = 0; turn < 10; turn += 1) yield* Effect.yieldNow;
      yield* Scope.close(scope, Exit.void);

      const text = output.map((chunk) => chunk.text).join("");
      assert.match(
        text,
        /Forwarding local port 41773 to 127\.0\.0\.1:4773 through the control master \(pid 300\)/u,
      );
      assert.match(
        text,
        /The control master ended \(exit 255\), so the forward on local port 41773 closed/u,
      );
      assert.isTrue(
        output.every((chunk) => chunk.source === "tunnel" && chunk.stream === "stderr"),
      );
      assert.includeMembers(logs, [
        "ssh.tunnel.masterForward.opened",
        "ssh.tunnel.masterForward.masterExited",
      ]);
      // Its master took the forward, so there was nothing to cancel.
      assert.lengthOf(ssh.control("cancel"), 0);
    }).pipe(
      Effect.provideService(SshOutputObserver, (chunk) =>
        Effect.sync(() => void output.push(chunk)),
      ),
      Effect.provide(Layer.merge(ssh.layer, Logger.layer([logger], { mergeWithExisting: false }))),
    );
  });

  it.effect("reports a cancelled forward", () => {
    const ssh = makeSpawner({ exitCode: 0 });
    const output: Array<SshOutputChunk> = [];
    return Effect.gen(function* () {
      const master = yield* makeMaster;
      const handle = yield* MasterForward.forwardOr(
        { master: master.lease, target, forward: FORWARD },
        notADirectTunnel,
      );
      yield* handle.kill();

      assert.match(
        output.map((chunk) => chunk.text).join(""),
        /Cancelled the forward on local port 41773; the control master stays up/u,
      );
    }).pipe(
      Effect.provideService(SshOutputObserver, (chunk) =>
        Effect.sync(() => void output.push(chunk)),
      ),
      Effect.provide(ssh.layer),
    );
  });

  it.effect("has nothing to cancel once the master is gone", () => {
    const ssh = makeSpawner({ exitCode: 0 });
    return Effect.gen(function* () {
      const master = yield* makeMaster;
      const handle = yield* MasterForward.forwardOr(
        { master: master.lease, target, forward: FORWARD },
        notADirectTunnel,
      );
      yield* master.exit;

      yield* handle.kill();

      assert.lengthOf(ssh.control("cancel"), 0);
    }).pipe(Effect.provide(ssh.layer));
  });

  it.effect("fails with ssh's reason when the master cannot forward the port", () => {
    const stderr = "mux_client_forward: forwarding request failed: Port forwarding failed\n";
    const ssh = makeSpawner({ exitCode: 255, stderr });
    return Effect.gen(function* () {
      const master = yield* makeMaster;
      const error = yield* MasterForward.forwardOr(
        { master: master.lease, target, forward: FORWARD },
        notADirectTunnel,
      ).pipe(Effect.flip);

      assert.isTrue(isSshCommandError(error));
      assert.include(isSshCommandError(error) ? error.stderr : "", "Port forwarding failed");
      assert.equal(master.kills(), 0);
    }).pipe(Effect.provide(ssh.layer));
  });

  it.effect("opens the tunnel directly when the target has no master", () => {
    const ssh = makeSpawner({ exitCode: 0 });
    return Effect.gen(function* () {
      const direct = exitedProcess(0);
      const handle = yield* MasterForward.forwardOr(
        { master: null, target, forward: FORWARD },
        Effect.succeed(direct),
      );

      assert.strictEqual(handle, direct);
      assert.lengthOf(ssh.spawned, 0);
    }).pipe(Effect.provide(ssh.layer));
  });

  it.effect("checks the master before a tunnel that rides it is reused, and only then", () => {
    const ssh = makeSpawner({ exitCode: 0 });
    return Effect.gen(function* () {
      const master = yield* makeMaster;
      const riding = yield* MasterForward.forwardOr(
        { master: master.lease, target, forward: FORWARD },
        notADirectTunnel,
      );
      let checks = 0;
      const check = Effect.sync(() => void (checks += 1));

      yield* MasterForward.whenRidingMaster(riding, check);
      yield* MasterForward.whenRidingMaster(exitedProcess(0), check);

      assert.equal(checks, 1);
    }).pipe(Effect.provide(ssh.layer));
  });
});
