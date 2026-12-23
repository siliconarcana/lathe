import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@lathe/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { layerProcessLauncher } from "../../serverStartup.ts";
import { DriveCheck, layerSpawner } from "./driveCheck.ts";
import * as NetworkFiles from "./NetworkFiles.ts";
import type { NetworkFileReply, NetworkFileRequest } from "./networkFilesWorker.ts";

const DRIVE = "/drive";

/** A drive whose calls go unanswered until the test answers them, and what became of each process. */
const heldDrive = (answer: (request: NetworkFileRequest) => NetworkFileReply | undefined) => {
  const state = {
    answer,
    asked: [] as Array<string>,
    started: 0,
    killed: 0,
    /** Ends the killed processes, as the kernel does once their calls return. */
    release: [] as Array<() => void>,
  };
  const host: NetworkFiles.NetworkFilesHost = {
    platform: "linux",
    readMounts: Effect.succeed([
      { path: "/", network: false },
      { path: DRIVE, network: true },
    ]),
    start: ({ onReply, onExit }) => {
      state.started += 1;
      return {
        send: (request) => {
          state.asked.push(`${request.call} ${request.path}`);
          const reply = state.answer(request);
          if (reply !== undefined) onReply(reply);
        },
        kill: () => {
          state.killed += 1;
          state.release.push(onExit);
        },
      };
    },
  };
  return { state, host };
};

const EPOCH = DateTime.toDate(DateTime.makeUnsafe(0));
/** What a `stat` answers with. */
const info = {
  type: "Directory",
  mtime: EPOCH,
  atime: EPOCH,
  birthtime: EPOCH,
  dev: 1n,
  rdev: 0n,
  ino: 1n,
  mode: 0n,
  nlink: 1n,
  uid: 0n,
  gid: 0n,
  size: 0n,
  blksize: 0n,
  blocks: 0n,
};

const silent = () => undefined;
const named =
  (name: string) =>
  ({ id }: NetworkFileRequest): NetworkFileReply => ({ id, value: name });

/** The native file system, which must not be asked about the drive. */
const native = (touched: Array<string> = []) =>
  FileSystem.makeNoop({
    realPath: (path) => Effect.sync(() => (touched.push(path), path)),
    writeFile: (path) => Effect.sync(() => void touched.push(path)),
  });

const reasonOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? /TimedOut|NotFound|Unknown/.exec(String(exit.cause))?.[0] : "answered";

describe("NetworkFiles", () => {
  it.effect("gives up on a drive that stops answering, and uses it again once it answers", () =>
    Effect.gen(function* () {
      const touched: Array<string> = [];
      const { state, host } = heldDrive(silent);
      const { fileSystem: files } = yield* NetworkFiles.make(native(touched), host);

      const waiting = yield* files.realPath(`${DRIVE}/a`).pipe(Effect.exit, Effect.forkChild);
      yield* TestClock.adjust("9 seconds");
      assert.isUndefined(waiting.pollUnsafe());
      yield* TestClock.adjust("1 second");
      assert.equal(reasonOf(yield* Fiber.join(waiting)), "TimedOut");
      assert.equal(state.killed, 1);

      // Later calls fail at once, and a write does not reach the drive.
      const asked = state.asked.length;
      assert.equal(reasonOf(yield* Effect.exit(files.realPath(`${DRIVE}/b`))), "TimedOut");
      assert.equal(
        reasonOf(yield* Effect.exit(files.writeFileString(`${DRIVE}/b`, ""))),
        "TimedOut",
      );
      assert.equal(state.asked.length, asked);
      assert.equal(yield* files.realPath("/local"), "/local");
      assert.deepEqual(touched, ["/local"]);

      state.answer = named("found");
      yield* TestClock.adjust("30 seconds");
      // Not the drive's top folder, which can answer while the rest does not.
      assert.equal(state.asked.at(-1), `open ${DRIVE}/a`);
      assert.equal(yield* files.realPath(`${DRIVE}/b`), "found");
      assert.equal(state.started, 2);
    }),
  );

  it.effect("asks the drive before a write that a link leads there", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const link = `${yield* fs.makeTempDirectoryScoped()}/settings.json`;
      yield* fs.symlink(`${DRIVE}/dotfiles/settings.json`, link);
      const { host } = heldDrive(silent);
      const { fileSystem: files } = yield* NetworkFiles.make(fs, host);
      const writes = yield* Effect.all(
        [
          Effect.exit(files.writeFileString(link, "")),
          Effect.exit(files.makeDirectory(DRIVE)),
          Effect.exit(Effect.scoped(files.open(link))),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.forkChild);
      // Found with real file calls, which the test clock does not wait for.
      yield* files.readLink(link);
      yield* TestClock.adjust("10 seconds");
      assert.deepEqual((yield* Fiber.join(writes)).map(reasonOf), [
        "TimedOut",
        "TimedOut",
        "TimedOut",
      ]);
      // The link itself is on this machine.
      assert.equal(yield* files.readLink(link), `${DRIVE}/dotfiles/settings.json`);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps the drives below an automounter apart", () =>
    Effect.gen(function* () {
      const { host } = heldDrive(({ id, path }) =>
        path.startsWith("/net/down") ? undefined : { id, value: "found" },
      );
      const { fileSystem: files } = yield* NetworkFiles.make(native(), {
        ...host,
        readMounts: Effect.succeed(
          ["/net", "/net/down/code", "/net/up/code"].map((path) => ({ path, network: true })),
        ),
      });
      yield* files.realPath("/net/down/code/a").pipe(Effect.exit, Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      assert.equal(yield* files.realPath("/net/up/code/a"), "found");
      assert.equal(reasonOf(yield* Effect.exit(files.realPath("/net/down/code/a"))), "TimedOut");
    }),
  );

  it.effect("reports a watched entry as replaced, not as written to", () =>
    Effect.gen(function* () {
      let found: "stalled" | { readonly ino: bigint } = { ino: 1n };
      const { host } = heldDrive(({ id }) =>
        found === "stalled" ? undefined : { id, value: { ...info, ...found } },
      );
      const { watchEntry } = yield* NetworkFiles.make(native(), host);
      assert.isUndefined(yield* watchEntry("/local/home", () => {}));
      let replaced = 0;
      let ready = false;
      const watch = yield* watchEntry(`${DRIVE}/home`, () => (ready = true));
      yield* Stream.runForEach(watch!, () => Effect.sync(() => (replaced += 1))).pipe(
        Effect.forkChild,
      );
      yield* TestClock.adjust("4 seconds");
      assert.isTrue(ready);
      found = "stalled";
      yield* TestClock.adjust("20 seconds");
      assert.equal(replaced, 0);
      found = { ino: 2n };
      yield* TestClock.adjust("1 minute");
      assert.equal(replaced, 1);
    }),
  );

  // The launcher is built first and shared, so a check the application adds later never reaches it.
  it.effect("guards the processes of the server as it starts up", () =>
    Effect.gen(function* () {
      const { host } = heldDrive(silent);
      const refused = yield* ChildProcessSpawner.ChildProcessSpawner.pipe(
        Effect.flatMap((spawner) => spawner.spawn(ChildProcess.make("true", [], { cwd: DRIVE }))),
        Effect.scoped,
        Effect.exit,
        Effect.provide(layerProcessLauncher.pipe(Layer.provide(NodeServices.layer))),
        Effect.provideService(NetworkFiles.Host, host),
        Effect.provideService(HostProcess.Platform, "darwin"),
        Effect.forkChild,
      );
      yield* TestClock.adjust("10 seconds");
      assert.equal(reasonOf(yield* Fiber.join(refused)), "TimedOut");
    }),
  );

  it.effect("starts no process in a folder on a drive that stopped answering", () =>
    Effect.gen(function* () {
      const { state, host } = heldDrive(silent);
      const { checkDrive } = yield* NetworkFiles.make(native(), host);
      const started: Array<string | undefined> = [];
      const recording = Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make((command) => {
          started.push(command._tag === "StandardCommand" ? command.options.cwd : undefined);
          return Effect.interrupt;
        }),
      );
      const spawnIn = (cwd: string) =>
        ChildProcessSpawner.ChildProcessSpawner.pipe(
          Effect.flatMap((spawner) => spawner.spawn(ChildProcess.make("git", ["status"], { cwd }))),
          Effect.scoped,
          Effect.exit,
          Effect.provide(
            layerSpawner.pipe(
              Layer.provide(recording),
              Layer.provide(Layer.succeed(DriveCheck, checkDrive)),
            ),
          ),
        );
      const refused = yield* Effect.forkChild(spawnIn(`${DRIVE}/repository`));
      yield* TestClock.adjust("10 seconds");
      assert.equal(reasonOf(yield* Fiber.join(refused)), "TimedOut");
      assert.deepEqual(state.asked, [`open ${DRIVE}/repository`]);
      yield* spawnIn("/local");
      assert.deepEqual(started, ["/local"]);
    }),
  );

  it.effect("notices a stall even when every caller gives up first", () =>
    Effect.gen(function* () {
      const { host } = heldDrive(silent);
      const { fileSystem: files } = yield* NetworkFiles.make(native(), host);
      yield* files.realPath(`${DRIVE}/a`).pipe(Effect.timeoutOption("1 second"), Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      assert.equal(reasonOf(yield* Effect.exit(files.realPath(`${DRIVE}/b`))), "TimedOut");
    }),
  );

  it.effect("does not take a long call, or one waiting its turn, for a stalled one", () =>
    Effect.gen(function* () {
      const replies: Array<(reply: { value: string } | { working: true }) => void> = [];
      const { host } = heldDrive(silent);
      const { fileSystem: files } = yield* NetworkFiles.make(native(), {
        ...host,
        start: ({ onReply }) => ({
          send: ({ id }) => void replies.push((reply) => onReply({ id, ...reply })),
          kill: () => {},
        }),
      });
      const calls = yield* Effect.forEach(
        Array.from({ length: 17 }, (_, index) => `${DRIVE}/${index}`),
        files.realPath,
        { concurrency: "unbounded" },
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust("8 seconds");
      assert.equal(replies.length, 16);
      for (const reply of replies) reply({ working: true });
      yield* TestClock.adjust("8 seconds");
      for (const reply of replies.slice(0, 16)) reply({ value: "found" });
      yield* TestClock.adjust("8 seconds");
      assert.equal(replies.length, 17);
      replies.at(-1)!({ value: "found" });
      assert.equal((yield* Fiber.join(calls)).length, 17);
    }),
  );

  it.effect("stops starting processes while the kernel holds the ones it ended", () =>
    Effect.gen(function* () {
      const { state, host } = heldDrive(silent);
      const { fileSystem: files } = yield* NetworkFiles.make(native(), host);
      yield* files.realPath(`${DRIVE}/a`).pipe(Effect.exit, Effect.forkChild);
      yield* TestClock.adjust("1 hour");
      assert.equal(state.started, 4);

      state.release[0]!();
      state.answer = named("found");
      yield* TestClock.adjust("30 seconds");
      assert.equal(yield* files.realPath(`${DRIVE}/a`), "found");
    }),
  );

  it.effect("starts a new process when the last one ended", () =>
    Effect.gen(function* () {
      const { state, host } = heldDrive(silent);
      let end = () => {};
      const { fileSystem: files } = yield* NetworkFiles.make(native(), {
        ...host,
        start: (handlers) => {
          end = handlers.onExit;
          return host.start(handlers);
        },
      });
      const waiting = yield* files.realPath(`${DRIVE}/a`).pipe(Effect.exit, Effect.forkChild);
      yield* TestClock.adjust("1 second");
      end();
      assert.equal(reasonOf(yield* Fiber.join(waiting)), "Unknown");
      state.answer = named("found");
      assert.equal(yield* files.realPath(`${DRIVE}/a`), "found");
    }),
  );

  it.effect("reports what is new on a watched drive once it answers", () =>
    Effect.gen(function* () {
      let entries: ReadonlyArray<readonly [string, string]> = [["HEAD", "1"]];
      const { state, host } = heldDrive(silent);
      const { fileSystem: files } = yield* NetworkFiles.make(native(), host);
      const events: Array<string> = [];
      let ready = false;
      yield* files.watch(DRIVE, { onReady: () => (ready = true) }).pipe(
        Stream.runForEach((event) => Effect.sync(() => events.push(`${event._tag} ${event.path}`))),
        Effect.forkChild,
      );
      // Subscribers wait for the watch, so a stalled drive must not hold them.
      yield* TestClock.adjust("10 seconds");
      assert.isTrue(ready);
      assert.deepEqual(events, []);

      state.answer = ({ id }) => ({ id, value: new Map(entries) });
      yield* TestClock.adjust("34 seconds");
      assert.deepEqual(events.splice(0), ["Create HEAD"]);

      entries = [
        ["HEAD", "2"],
        ["index", "1"],
      ];
      yield* TestClock.adjust("2 seconds");
      assert.deepEqual(events.splice(0), ["Update HEAD", "Create index"]);

      entries = [["HEAD", "2"]];
      yield* TestClock.adjust("2 seconds");
      assert.deepEqual(events.splice(0), ["Remove index"]);
      yield* TestClock.adjust("1 minute");
      assert.deepEqual(events, []);

      // A stall removes nothing, and does not make the watch look less often afterwards.
      const { answer } = state;
      state.answer = silent;
      yield* TestClock.adjust("12 seconds");
      state.answer = answer;
      entries = [["HEAD", "3"]];
      yield* TestClock.adjust("34 seconds");
      assert.deepEqual(events, ["Update HEAD"]);
    }),
  );

  it.live("answers as the native file system does, through links that lead to the drive", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const drive = path.join(root, "drive");
      yield* fs.makeDirectory(path.join(drive, "folder"), { recursive: true });
      yield* fs.writeFile(path.join(drive, "large"), new Uint8Array(3_000_000).fill(7));
      yield* fs.writeFileString(path.join(drive, "folder/file"), "text");
      yield* fs.symlink("folder", path.join(drive, "link"));
      yield* fs.symlink("drive", path.join(root, "way-in"));

      const start = NetworkFiles.spawnWorker({
        executable: process.execPath,
        isExecutable: false,
        environment: process.env,
      });
      const asked: Array<string> = [];
      const unreachable = FileSystem.makeNoop({});
      const { fileSystem: files } = yield* NetworkFiles.make(unreachable, {
        platform: yield* HostProcess.Platform,
        readMounts: Effect.succeed([{ path: drive, network: true }]),
        start: (handlers) => {
          const worker = start(handlers);
          return {
            ...worker,
            send: (request) => {
              asked.push(request.call);
              worker.send(request);
            },
          };
        },
      });

      const wayIn = path.join(root, "way-in");
      const details = (from: FileSystem.FileSystem) =>
        Effect.all([from.stat(path.join(wayIn, "large")), from.lstat(path.join(wayIn, "link"))]);
      const contents = (from: FileSystem.FileSystem) =>
        Effect.all([
          from.realPath(path.join(wayIn, "link/file")),
          from.readLink(path.join(wayIn, "link")),
          from.readDirectoryEntries(wayIn),
          from.readDirectory(wayIn, { recursive: true }).pipe(Effect.map((names) => names.sort())),
          from.readFile(path.join(wayIn, "large")).pipe(Effect.map((data) => Buffer.from(data))),
          from.readFileString(path.join(wayIn, "folder/file")),
          from.exists(path.join(wayIn, "missing")),
          from.exists(wayIn),
          from.readFile(path.join(wayIn, "folder")).pipe(
            Effect.flip,
            Effect.map((error) => error.reason._tag),
          ),
        ]);
      // Before the contents: reading them moves the access times on Linux.
      assert.deepEqual(yield* details(files), yield* details(fs));
      assert.deepEqual(yield* contents(files), yield* contents(fs));
      assert.equal(asked.length, 11);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
