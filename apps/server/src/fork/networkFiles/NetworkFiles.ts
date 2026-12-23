// oxlint-disable effecttsgo/node-builtin-import -- the worker process is an external runtime boundary.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@lathe/shared/HostProcess";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as AsarSafeFileSystem from "../../AsarSafeFileSystem.ts";
import { DriveCheck, DriveEntryWatch } from "./driveCheck.ts";
import { makeNetworkMountOf, type MountEntry, readMounts } from "./networkMounts.ts";
import { isStalled } from "./stalls.ts";
import type {
  FolderSnapshot,
  NetworkFileCall,
  NetworkFileCalls,
  NetworkFileInfo,
  NetworkFileReply,
  NetworkFileRequest,
} from "./networkFilesWorker.ts";

const CHECK_INTERVAL = Duration.seconds(1);
/**
 * A mount is not responding once a call gets no reply for this many checks in a row. Checks are
 * counted, not elapsed time, so a computer that slept does not wake up to stalled mounts.
 */
const SILENT_CHECKS = 10;
/** How long a mount that is not responding is left alone before it is tried again. */
const RETRY_INTERVAL = Duration.seconds(30);
/** A process the kernel holds in a call cannot be ended, so a mount gets this many of them at most. */
const MAX_HELD_PROCESSES = 4;
/** Calls one mount runs at once. The rest queue here, where they are not taken for stalled ones. */
const CONCURRENT_CALLS = 16;
/** Twice the calls: a folder snapshot reads several entries at once. */
const WORKER_THREADS = CONCURRENT_CALLS * 2;
const MOUNTS_TTL = Duration.seconds(30);
/** Network file systems do not report what other machines change, so a watch looks for itself. */
const POLL_INTERVAL_MS = 2_000;
/** The number of links the kernel follows before it calls a path a loop. */
const MAX_LINKS = 40;

export interface NetworkFilesProcess {
  readonly send: (request: NetworkFileRequest) => void;
  readonly kill: () => void;
}

/** What the file system needs from the machine. Tests replace it to hold calls like a dead server. */
export interface NetworkFilesHost {
  readonly platform: NodeJS.Platform;
  readonly readMounts: Effect.Effect<ReadonlyArray<MountEntry>, PlatformError.PlatformError>;
  readonly start: (handlers: {
    readonly onReply: (reply: NetworkFileReply) => void;
    /** Called once, when the process is gone. */
    readonly onExit: () => void;
  }) => NetworkFilesProcess;
}

/** Replaces the machine. Tests set it to hold calls the way a dead server does. */
export const Host = Context.Reference<NetworkFilesHost | undefined>(
  "lathe/fork/networkFiles/NetworkFiles/Host",
  { defaultValue: () => undefined },
);

interface CallFailure {
  readonly _tag: PlatformError.SystemErrorTag;
  readonly description?: string;
  readonly syscall?: string | undefined;
  readonly cause?: unknown;
}

interface RunningCall {
  silentChecks: number;
  readonly onChunk: ((chunk: Uint8Array) => void) | undefined;
  readonly done: Deferred.Deferred<unknown, CallFailure>;
}

interface RunningProcess {
  readonly process: NetworkFilesProcess;
  readonly calls: Map<number, RunningCall>;
  abandoned: boolean;
}

/** Runs the calls on one network mount in a process of its own, and gives up on it when it stalls. */
const makeMount = Effect.fnUntraced(function* (path: string, host: NetworkFilesHost) {
  const scope = yield* Effect.scope;
  const slots = yield* Semaphore.make(CONCURRENT_CALLS);
  const notResponding: CallFailure = {
    _tag: "TimedOut",
    description: `The network drive at ${path} is not responding`,
  };
  const alive = new Set<NetworkFilesProcess>();
  let running: RunningProcess | undefined;
  let stalled = false;
  let held = 0;
  let nextId = 0;

  const failCalls = (target: RunningProcess, failure: CallFailure) => {
    for (const call of target.calls.values()) Deferred.doneUnsafe(call.done, Effect.fail(failure));
    target.calls.clear();
  };

  const start = (): RunningProcess => {
    const calls: RunningProcess["calls"] = new Map();
    const process = host.start({
      onReply: (reply) => {
        const call = calls.get(reply.id);
        if (call === undefined) return;
        call.silentChecks = 0;
        if ("working" in reply) return;
        if ("chunk" in reply) return call.onChunk?.(reply.chunk);
        calls.delete(reply.id);
        Deferred.doneUnsafe(
          call.done,
          "value" in reply
            ? Effect.succeed(reply.value)
            : Effect.fail({
                _tag: AsarSafeFileSystem.errorTag(reply.error.code),
                syscall: reply.error.syscall,
                cause: Object.assign(new Error(reply.error.message), reply.error),
              }),
        );
      },
      onExit: () => {
        alive.delete(process);
        if (started.abandoned) held -= 1;
        if (running === started) running = undefined;
        failCalls(started, {
          _tag: "Unknown",
          description: `The process reading the network drive at ${path} ended`,
        });
      },
    });
    alive.add(process);
    const started: RunningProcess = { process, calls, abandoned: false };
    return started;
  };

  const abandon = Effect.fnUntraced(function* (target: RunningProcess, stalledPath: string) {
    if (target.abandoned) return;
    target.abandoned = true;
    held += 1;
    if (running === target) running = undefined;
    target.process.kill();
    failCalls(target, notResponding);
    if (stalled) return;
    stalled = true;
    yield* Effect.logWarning("Network drive is not responding", { path });
    yield* Effect.forkIn(recover(stalledPath), scope);
  });

  const ask = Effect.fnUntraced(function* (
    target: RunningProcess,
    request: NetworkFileCall,
    onChunk?: (chunk: Uint8Array) => void,
  ) {
    const call: RunningCall = {
      silentChecks: 0,
      onChunk,
      done: yield* Deferred.make<unknown, CallFailure>(),
    };
    const id = nextId++;
    target.calls.set(id, call);
    target.process.send({ ...request, id });
    for (;;) {
      const settled = yield* Effect.timeoutOption(Deferred.await(call.done), CHECK_INTERVAL);
      if (Option.isSome(settled)) return settled.value;
      call.silentChecks += 1;
      if (call.silentChecks >= SILENT_CHECKS) yield* abandon(target, request.path);
    }
  });

  // Asks for what stalled, since the rest of the mount can answer meanwhile, and opens it, because
  // a stalled mount can still answer `stat`.
  const recover = Effect.fnUntraced(function* (stalledPath: string): Effect.fn.Return<void> {
    while (stalled) {
      yield* Effect.sleep(RETRY_INTERVAL);
      if (held >= MAX_HELD_PROCESSES) continue;
      const trial = start();
      const answered = yield* ask(trial, { call: "open", path: stalledPath }).pipe(
        // An error is an answer too, unless the process never got one.
        Effect.as(true),
        Effect.catch((failure) => Effect.succeed(failure.cause !== undefined)),
      );
      if (!answered) continue;
      running = trial;
      stalled = false;
      yield* Effect.logInfo("Network drive is responding again", { path });
    }
  });

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const process of alive) process.kill();
    }),
  );

  /**
   * The call runs to its end or its deadline even when its caller gives up first, so callers with
   * short timeouts of their own cannot fill the mount's process with calls nobody watches.
   */
  const call = <Name extends keyof NetworkFileCalls>(
    request: Extract<NetworkFileCall, { readonly call: Name }>,
    onChunk?: (chunk: Uint8Array) => void,
  ): Effect.Effect<NetworkFileCalls[Name]["output"], CallFailure> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        if (stalled) return yield* Effect.fail(notResponding);
        yield* restore(Semaphore.take(slots, 1));
        // The process runs in `/`, so a relative path has to be resolved here.
        const absolute = { ...request, path: absolutePath(request.path) };
        const fiber = yield* Effect.suspend(() =>
          stalled ? Effect.fail(notResponding) : ask((running ??= start()), absolute, onChunk),
        ).pipe(
          Effect.ensuring(Semaphore.release(slots, 1)),
          Effect.forkIn(scope, { startImmediately: true }),
        );
        return (yield* restore(Fiber.join(fiber))) as NetworkFileCalls[Name]["output"];
      }),
    );

  return { call };
});

const absolutePath = (path: string) => (NodePath.isAbsolute(path) ? path : NodePath.resolve(path));

type Mount = Effect.Success<ReturnType<typeof makeMount>>;

const fileInfo = (info: NetworkFileInfo): FileSystem.File.Info => ({
  type: info.type,
  mtime: Option.some(info.mtime),
  atime: Option.some(info.atime),
  birthtime: Option.some(info.birthtime),
  // Node reports unsigned 64-bit values at or above 2^63 as negative.
  dev: BigInt.asUintN(64, info.dev),
  rdev: Option.some(BigInt.asUintN(64, info.rdev)),
  ino: Option.some(BigInt.asUintN(64, info.ino)),
  mode: Number(info.mode),
  nlink: Option.some(BigInt.asUintN(64, info.nlink)),
  uid: Option.some(Number(info.uid)),
  gid: Option.some(Number(info.gid)),
  size: ByteSize.bytes(info.size),
  blksize: Option.some(ByteSize.bytes(info.blksize)),
  blocks: Option.some(info.blocks),
});

const EMPTY_FOLDER: FolderSnapshot = new Map();

const changesBetween = (
  before: FolderSnapshot,
  after: FolderSnapshot,
): ReadonlyArray<FileSystem.WatchEvent> => {
  const events: Array<FileSystem.WatchEvent> = [];
  for (const [path, stamp] of after) {
    const previous = before.get(path);
    if (previous === undefined) events.push({ _tag: "Create", path });
    else if (previous !== stamp) events.push({ _tag: "Update", path });
  }
  for (const path of before.keys()) {
    if (!after.has(path)) events.push({ _tag: "Remove", path });
  }
  return events;
};

/**
 * Wraps `native` so a call on a network mount never runs in this process. The kernel can hold such
 * a call forever, and four of them take every thread Node has for files, on every drive.
 */
export const make = Effect.fnUntraced(function* (
  native: FileSystem.FileSystem,
  host: NetworkFilesHost,
) {
  const scope = yield* Effect.scope;
  const mounts = new Map<string, Mount>();
  let known: ReadonlyArray<MountEntry> = [];
  const table = yield* Effect.cachedWithTTL(
    host.readMounts.pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not read the mounted drives", { cause }).pipe(Effect.as(known)),
      ),
      Effect.map((entries) => {
        known = entries;
        return {
          any: entries.some((entry) => entry.network),
          networkMountOf: makeNetworkMountOf(entries, host.platform),
          links: new Map<string, string | null>(),
        };
      }),
    ),
    MOUNTS_TTL,
  );

  /**
   * The network mount `path` leads to, found without touching it. `followLast` is off for a call
   * about a link itself.
   */
  const mountPathOf = Effect.fnUntraced(function* (path: string, followLast: boolean) {
    const { any, networkMountOf, links } = yield* table;
    if (!any) return undefined;
    let current = "/";
    const rest = NodePath.resolve(path).split("/").filter(Boolean);
    let followed = 0;
    for (let name = rest.shift(); name !== undefined; name = rest.shift()) {
      const next = NodePath.join(current, name);
      if (networkMountOf(next) !== undefined) return networkMountOf(NodePath.join(next, ...rest));
      if (rest.length === 0 && !followLast) return undefined;
      let link = links.get(next);
      if (link === undefined) {
        link = yield* Effect.promise(() =>
          NodeFSP.readlink(next).catch((error: NodeJS.ErrnoException) =>
            error.code === "ENOENT" ? undefined : null,
          ),
        );
        // Nothing is there, so nothing below it is either.
        if (link === undefined) return undefined;
        links.set(next, link);
      }
      if (link === null) {
        current = next;
        continue;
      }
      followed += 1;
      if (followed > MAX_LINKS) return undefined;
      rest.unshift(...NodePath.resolve(current, link).split("/").filter(Boolean));
      current = "/";
    }
    return networkMountOf(current);
  });

  const mountOfPath = Effect.fnUntraced(function* (path: string, followLast = true) {
    const mountPath = yield* mountPathOf(path, followLast);
    if (mountPath === undefined) return undefined;
    const existing = mounts.get(mountPath);
    if (existing !== undefined) return existing;
    const made = yield* makeMount(mountPath, host).pipe(Effect.provideService(Scope.Scope, scope));
    // Another call can have made it meanwhile. An unused one has started nothing.
    const mount = mounts.get(mountPath) ?? made;
    mounts.set(mountPath, mount);
    return mount;
  });

  const platformError = (method: string, path: string) => (failure: CallFailure) =>
    PlatformError.systemError({
      ...failure,
      module: "FileSystem",
      method,
      pathOrDescriptor: path,
    });

  /** Runs a read in the mount's process, or `local` when the path is on this machine. */
  const read = <Name extends keyof NetworkFileCalls, A>(
    request: Extract<NetworkFileCall, { readonly call: Name }>,
    local: Effect.Effect<A, PlatformError.PlatformError>,
    result: (output: NetworkFileCalls[Name]["output"]) => A,
  ): Effect.Effect<A, PlatformError.PlatformError> =>
    // These two are about a link, wherever it leads.
    Effect.flatMap(
      mountOfPath(request.path, request.call !== "lstat" && request.call !== "readLink"),
      (mount) =>
        mount === undefined
          ? local
          : mount
              .call<Name>(request)
              .pipe(Effect.map(result), Effect.mapError(platformError(request.call, request.path))),
    );

  const checkDrive = (method: string, path: string) =>
    Effect.flatMap(mountOfPath(path), (mount) =>
      mount === undefined
        ? Effect.void
        : mount.call<"open">({ call: "open", path }).pipe(
            // Any other failure is an answer, and the caller's own to find.
            Effect.catchIf(
              (failure) => failure._tag !== "TimedOut",
              () => Effect.void,
            ),
            Effect.mapError(platformError(method, path)),
          ),
    );

  /**
   * Runs a write here once the drive answers for its folder. It has no deadline, since a write
   * given up on could still land after its caller was told it did not.
   */
  const write = <A, E, R>(
    method: string,
    paths: ReadonlyArray<string>,
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | PlatformError.PlatformError, R> =>
    Effect.forEach(
      paths,
      Effect.fnUntraced(function* (path) {
        // The folder has to answer, unless the path itself is what leads to the drive.
        const folder = NodePath.dirname(NodePath.resolve(path));
        yield* checkDrive(method, (yield* mountOfPath(folder)) === undefined ? path : folder);
      }),
      { discard: true },
    ).pipe(Effect.andThen(effect));

  const readFile = (path: string) =>
    Effect.flatMap(mountOfPath(path), (mount) => {
      if (mount === undefined) return native.readFile(path);
      const chunks: Array<Uint8Array> = [];
      return mount
        .call<"readFile">({ call: "readFile", path }, (chunk) => chunks.push(chunk))
        .pipe(
          Effect.map((): Uint8Array => Buffer.concat(chunks)),
          Effect.mapError(platformError("readFile", path)),
        );
    });

  /** Looks at the folder again and again, and reports what changed. A stall is not a change. */
  const poll = (
    mount: Mount,
    path: string,
    options: FileSystem.WatchOptions | undefined,
  ): Stream.Stream<FileSystem.WatchEvent, PlatformError.PlatformError> => {
    const look = mount.call<"snapshot">({
      call: "snapshot",
      path,
      recursive: options?.recursive ?? false,
    });
    const first = look.pipe(
      Effect.catchIf(
        (failure) => failure._tag === "TimedOut",
        // What is there once the drive answers is then all news.
        () => Effect.succeed(EMPTY_FOLDER),
      ),
      Effect.mapError(platformError("watch", path)),
      Effect.tap(() => Effect.sync(() => options?.onReady?.())),
    );
    const next = Effect.fnUntraced(function* (before: FolderSnapshot) {
      const startedAt = yield* Clock.currentTimeMillis;
      const after = yield* look.pipe(
        Effect.catch((failure) =>
          Effect.succeed(failure._tag === "NotFound" ? EMPTY_FOLDER : undefined),
        ),
      );
      if (after === undefined) return { after: before, wait: POLL_INTERVAL_MS };
      // A large folder on a slow drive is looked at less often.
      const took = (yield* Clock.currentTimeMillis) - startedAt;
      return { after, wait: Math.max(POLL_INTERVAL_MS, took * 10) };
    });
    return Stream.unwrap(
      Effect.map(first, (initial) =>
        Stream.unfold({ before: initial, wait: POLL_INTERVAL_MS }, ({ before, wait }) =>
          Effect.sleep(wait).pipe(
            Effect.andThen(next(before)),
            Effect.map(
              ({ after, wait }) =>
                [changesBetween(before, after), { before: after, wait }] as const,
            ),
          ),
        ).pipe(Stream.flatMap(Stream.fromIterable)),
      ),
    );
  };

  const watchEntry = (path: string, onReady: () => void) =>
    Effect.map(mountOfPath(NodePath.dirname(NodePath.resolve(path))), (mount) => {
      if (mount === undefined) return undefined;
      // Undefined says nothing, null says nothing is there.
      const look = fileSystem.stat(path).pipe(
        Effect.map((info) => `${info.dev}:${Option.getOrUndefined(info.ino)}`),
        Effect.catch((error) => Effect.succeed(isStalled(error) ? undefined : null)),
      );
      return Stream.unwrap(
        Effect.map(
          Effect.tap(look, () => Effect.sync(onReady)),
          (first) =>
            Stream.unfold(first, (before) =>
              Effect.sleep(POLL_INTERVAL_MS).pipe(
                Effect.andThen(look),
                Effect.map((found) => {
                  const after = found === undefined ? before : found;
                  return [after !== before, after] as const;
                }),
              ),
            ),
        ),
      ).pipe(
        Stream.filter((replaced) => replaced),
        Stream.map(() => undefined),
      );
    });

  const temporary = <A, E, R>(
    method: string,
    options: { readonly directory?: string | undefined } | undefined,
    effect: Effect.Effect<A, E, R>,
  ) =>
    options?.directory === undefined
      ? effect
      : write(method, [NodePath.join(options.directory, "new")], effect);

  const fileSystem = FileSystem.make({
    ...native,
    access: (path, options) =>
      read<"access", void>(
        {
          call: "access",
          path,
          mode:
            NodeFS.constants.F_OK |
            (options?.readable ? NodeFS.constants.R_OK : 0) |
            (options?.writable ? NodeFS.constants.W_OK : 0),
        },
        native.access(path, options),
        () => undefined,
      ),
    stat: (path) =>
      read<"stat", FileSystem.File.Info>({ call: "stat", path }, native.stat(path), fileInfo),
    lstat: (path) =>
      read<"lstat", FileSystem.File.Info>({ call: "lstat", path }, native.lstat(path), fileInfo),
    realPath: (path) =>
      read<"realPath", string>({ call: "realPath", path }, native.realPath(path), (found) => found),
    readLink: (path) =>
      read<"readLink", string>({ call: "readLink", path }, native.readLink(path), (found) => found),
    readDirectory: (path, options) =>
      read<"readDirectory", Array<string>>(
        { call: "readDirectory", path, recursive: options?.recursive ?? false },
        native.readDirectory(path, options),
        (found) => found,
      ),
    readDirectoryEntries: (path) =>
      read<"readDirectoryEntries", NetworkFileCalls["readDirectoryEntries"]["output"]>(
        { call: "readDirectoryEntries", path },
        native.readDirectoryEntries(path),
        (found) => found,
      ),
    readFile,
    watch: (path, options) =>
      Stream.unwrap(
        Effect.map(mountOfPath(path), (mount) =>
          mount === undefined ? native.watch(path, options) : poll(mount, path, options),
        ),
      ),
    open: (path, options) => write("open", [path], native.open(path, options)),
    writeFile: (path, data, options) =>
      write("writeFile", [path], native.writeFile(path, data, options)),
    makeDirectory: (path, options) =>
      write("makeDirectory", [path], native.makeDirectory(path, options)),
    remove: (path, options) => write("remove", [path], native.remove(path, options)),
    rename: (from, to) => write("rename", [from, to], native.rename(from, to)),
    copy: (from, to, options) => write("copy", [from, to], native.copy(from, to, options)),
    copyFile: (from, to) => write("copyFile", [from, to], native.copyFile(from, to)),
    link: (from, to) => write("link", [from, to], native.link(from, to)),
    symlink: (from, to) => write("symlink", [to], native.symlink(from, to)),
    truncate: (path, length) => write("truncate", [path], native.truncate(path, length)),
    chmod: (path, mode) => write("chmod", [path], native.chmod(path, mode)),
    chown: (path, uid, gid) => write("chown", [path], native.chown(path, uid, gid)),
    utimes: (path, atime, mtime) => write("utimes", [path], native.utimes(path, atime, mtime)),
    makeTempDirectory: (options) =>
      temporary("makeTempDirectory", options, native.makeTempDirectory(options)),
    makeTempDirectoryScoped: (options) =>
      temporary("makeTempDirectoryScoped", options, native.makeTempDirectoryScoped(options)),
    makeTempFile: (options) => temporary("makeTempFile", options, native.makeTempFile(options)),
    makeTempFileScoped: (options) =>
      temporary("makeTempFileScoped", options, native.makeTempFileScoped(options)),
  });
  return { fileSystem, watchEntry, checkDrive: (path: string) => checkDrive("open", path) };
});

/** Starts `__network-files` with threads of its own, in a folder that is never on a network drive. */
export const spawnWorker =
  (machine: {
    readonly executable: string;
    readonly isExecutable: boolean;
    readonly environment: NodeJS.ProcessEnv;
  }): NetworkFilesHost["start"] =>
  ({ onReply, onExit }) => {
    // In a bundle import.meta.url is bin.mjs; development and tests use this source module.
    const entry = NodeURL.fileURLToPath(
      new URL(import.meta.url.endsWith(".ts") ? "../../bin.ts" : "./bin.mjs", import.meta.url),
    );
    const spawn = () =>
      NodeChildProcess.spawn(
        machine.executable,
        [...(machine.isExecutable ? [] : [entry]), "__network-files"],
        {
          cwd: "/",
          stdio: ["ignore", "ignore", "ignore", "ipc"],
          serialization: "advanced",
          windowsHide: true,
          env: {
            ...machine.environment,
            ELECTRON_RUN_AS_NODE: "1",
            UV_THREADPOOL_SIZE: String(WORKER_THREADS),
          },
        },
      );
    let worker: ReturnType<typeof spawn>;
    try {
      worker = spawn();
    } catch {
      // Node throws when the machine is out of memory for another process. The next call tries again.
      queueMicrotask(onExit);
      return { send: () => {}, kill: () => {} };
    }
    worker.on("message", (reply) => onReply(reply as NetworkFileReply));
    // A process that never started has no `exit`.
    worker.on("error", () => {
      if (worker.pid === undefined) onExit();
    });
    worker.on("exit", onExit);
    return {
      // A failed send means the worker ended, and `exit` settles its calls.
      send: (request) => {
        if (worker.connected) worker.send(request, () => {});
      },
      kill: () => {
        worker.kill("SIGKILL");
        // The kernel can hold it past this, and the server must still be able to exit.
        if (worker.connected) worker.disconnect();
        worker.unref();
      },
    };
  };

/** Follows a layer that provides the native file system, and replaces it. */
const layer = Layer.effectContext(
  Effect.gen(function* () {
    const native = yield* FileSystem.FileSystem;
    const platform = yield* HostProcess.Platform;
    const machine = yield* Effect.all({
      executable: HostProcess.ExecutablePath,
      isExecutable: HostProcess.IsExecutable,
      environment: HostProcess.Environment,
    });
    // Windows gives up on a network drive by itself.
    if (platform !== "darwin" && platform !== "linux") {
      return Context.make(FileSystem.FileSystem, native);
    }
    const { fileSystem, checkDrive, watchEntry } = yield* make(
      native,
      (yield* Host) ?? {
        platform,
        readMounts: Effect.tryPromise({
          try: () => readMounts(platform),
          catch: (cause) =>
            PlatformError.systemError({
              _tag: "Unknown",
              module: "NetworkFiles",
              method: "readMounts",
              cause,
            }),
        }),
        start: spawnWorker(machine),
      },
    );
    return Context.make(FileSystem.FileSystem, fileSystem).pipe(
      Context.add(DriveCheck, checkDrive),
      Context.add(DriveEntryWatch, watchEntry),
    );
  }),
);

/** The server's one file system. Startup and the application both build on it, so it is made once. */
export const layerServer = layer.pipe(
  Layer.provide(AsarSafeFileSystem.layer),
  Layer.provide(NodeServices.layer),
);
