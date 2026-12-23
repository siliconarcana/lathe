// oxlint-disable effecttsgo/node-builtin-import -- the worker process answers raw file system calls.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

export type FileType =
  | "File"
  | "Directory"
  | "SymbolicLink"
  | "BlockDevice"
  | "CharacterDevice"
  | "FIFO"
  | "Socket"
  | "Unknown";

export interface NetworkFileInfo {
  readonly type: FileType;
  readonly mtime: Date;
  readonly atime: Date;
  readonly birthtime: Date;
  readonly dev: bigint;
  readonly rdev: bigint;
  readonly ino: bigint;
  readonly mode: bigint;
  readonly nlink: bigint;
  readonly uid: bigint;
  readonly gid: bigint;
  readonly size: bigint;
  readonly blksize: bigint;
  readonly blocks: bigint;
}

/** What a folder looked like when it was read: a stamp for each entry, by its path from there. */
export type FolderSnapshot = ReadonlyMap<string, string>;

/** Every call the worker answers, and what it answers with. */
export interface NetworkFileCalls {
  readonly access: { readonly input: { readonly mode: number }; readonly output: undefined };
  readonly stat: { readonly input: {}; readonly output: NetworkFileInfo };
  readonly lstat: { readonly input: {}; readonly output: NetworkFileInfo };
  readonly realPath: { readonly input: {}; readonly output: string };
  readonly readLink: { readonly input: {}; readonly output: string };
  readonly readDirectory: {
    readonly input: { readonly recursive: boolean };
    readonly output: Array<string>;
  };
  readonly readDirectoryEntries: {
    readonly input: {};
    readonly output: ReadonlyArray<{ readonly name: string; readonly type: FileType }>;
  };
  /** Answers in `chunk` replies. */
  readonly readFile: { readonly input: {}; readonly output: undefined };
  /** Opens the path and closes it: the call a stalled mount holds even while it answers `stat`. */
  readonly open: { readonly input: {}; readonly output: undefined };
  readonly snapshot: {
    readonly input: { readonly recursive: boolean };
    readonly output: FolderSnapshot;
  };
}

export type NetworkFileCall = {
  [Name in keyof NetworkFileCalls]: {
    readonly call: Name;
    readonly path: string;
  } & NetworkFileCalls[Name]["input"];
}[keyof NetworkFileCalls];

export type NetworkFileRequest = NetworkFileCall & { readonly id: number };

export type NetworkFileReply =
  | { readonly id: number; readonly value: unknown }
  | {
      readonly id: number;
      readonly error: {
        readonly message: string;
        readonly code: string | undefined;
        readonly errno: number | undefined;
        readonly syscall: string | undefined;
      };
    }
  | { readonly id: number; readonly chunk: Uint8Array }
  /** Sent between the steps of a long call, so it is not taken for a stalled one. */
  | { readonly id: number; readonly working: true };

// Each chunk shows the drive is answering, so a slow one must finish a chunk well within the deadline.
const CHUNK_BYTES = 64 * 1024;

const fileType = (entry: NodeFS.Dirent | NodeFS.BigIntStats): FileType =>
  entry.isFile()
    ? "File"
    : entry.isDirectory()
      ? "Directory"
      : entry.isSymbolicLink()
        ? "SymbolicLink"
        : entry.isBlockDevice()
          ? "BlockDevice"
          : entry.isCharacterDevice()
            ? "CharacterDevice"
            : entry.isFIFO()
              ? "FIFO"
              : entry.isSocket()
                ? "Socket"
                : "Unknown";

const fileInfo = (stats: NodeFS.BigIntStats): NetworkFileInfo => ({
  type: fileType(stats),
  mtime: stats.mtime,
  atime: stats.atime,
  birthtime: stats.birthtime,
  dev: stats.dev,
  rdev: stats.rdev,
  ino: stats.ino,
  mode: stats.mode,
  nlink: stats.nlink,
  uid: stats.uid,
  gid: stats.gid,
  size: stats.size,
  blksize: stats.blksize,
  blocks: stats.blocks,
});

const stampOf = (stats: NodeFS.BigIntStats) =>
  `${stats.ino}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`;

type EntersFolder = (path: string, entry: NodeFS.Dirent) => boolean | Promise<boolean>;

const entersNone: EntersFolder = () => false;
const entersFolders: EntersFolder = (_, entry) => entry.isDirectory();
/** As Node's own recursive listing does. */
const entersFoldersAndLinks: EntersFolder = (path, entry) =>
  entry.isDirectory() ||
  (entry.isSymbolicLink() &&
    NodeFSP.stat(path).then(
      (stats) => stats.isDirectory(),
      () => false,
    ));

/** Every entry below `root`, by its path from there, one folder at a time. */
async function* walk(root: string, enters: EntersFolder) {
  const pending = [""];
  for (let folder = pending.shift(); folder !== undefined; folder = pending.shift()) {
    const entries = await NodeFSP.readdir(NodePath.join(root, folder), {
      withFileTypes: true,
    }).catch((error: NodeJS.ErrnoException) => {
      // A folder below the root can go away while its parent is read.
      if (folder !== "" && error.code === "ENOENT") return [];
      throw error;
    });
    const paths = entries.map((entry) => NodePath.join(folder, entry.name));
    for (const [index, entry] of entries.entries()) {
      const path = paths[index]!;
      if (await enters(NodePath.join(root, path), entry)) pending.push(path);
    }
    yield paths;
  }
}

const snapshot = async (
  path: string,
  recursive: boolean,
  working: () => void,
): Promise<FolderSnapshot> => {
  const own = await NodeFSP.stat(path, { bigint: true });
  if (!own.isDirectory()) {
    return new Map([[NodePath.basename(path), stampOf(own)]]);
  }
  const entries = new Map<string, string>();
  for await (const paths of walk(path, recursive ? entersFolders : entersNone)) {
    // Batched, so one folder with many entries leaves threads for the other calls.
    for (let start = 0; start < paths.length; start += 8) {
      await Promise.all(
        paths.slice(start, start + 8).map(async (entry) => {
          const stats = await NodeFSP.lstat(NodePath.join(path, entry), { bigint: true }).catch(
            (error: NodeJS.ErrnoException) => {
              if (error.code === "ENOENT") return undefined;
              throw error;
            },
          );
          if (stats !== undefined) entries.set(entry, stampOf(stats));
        }),
      );
      working();
    }
  }
  return entries;
};

// O_NONBLOCK, or a pipe with no writer would pass for a drive that stopped answering.
const openToRead = (path: string) =>
  NodeFSP.open(path, NodeFS.constants.O_RDONLY | NodeFS.constants.O_NONBLOCK);

const readFile = async (path: string, chunk: (data: Uint8Array) => Promise<void>) => {
  const file = await openToRead(path);
  try {
    for (;;) {
      const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(CHUNK_BYTES), 0);
      if (bytesRead === 0) return;
      await chunk(buffer.subarray(0, bytesRead));
    }
  } finally {
    await file.close();
  }
};

const answer = async (
  request: NetworkFileRequest,
  send: (reply: NetworkFileReply) => Promise<void>,
): Promise<unknown> => {
  const { id, path } = request;
  const working = () => void send({ id, working: true });
  switch (request.call) {
    case "access":
      return NodeFSP.access(path, request.mode);
    case "stat":
      return fileInfo(await NodeFSP.stat(path, { bigint: true }));
    case "lstat":
      return fileInfo(await NodeFSP.lstat(path, { bigint: true }));
    case "realPath":
      return NodeFSP.realpath(path);
    case "readLink":
      return NodeFSP.readlink(path);
    case "readDirectory": {
      if (!request.recursive) return NodeFSP.readdir(path);
      const found: Array<string> = [];
      for await (const paths of walk(path, entersFoldersAndLinks)) {
        for (const entry of paths) found.push(entry);
        working();
      }
      return found;
    }
    case "readDirectoryEntries":
      return (await NodeFSP.readdir(path, { withFileTypes: true })).map((entry) => ({
        name: entry.name,
        type: fileType(entry),
      }));
    case "readFile":
      return readFile(path, (chunk) => send({ id, chunk }));
    case "open":
      return (await openToRead(path)).close();
    case "snapshot":
      return snapshot(path, request.recursive, working);
  }
};

/**
 * Answers the server's file system calls on one network mount, on this process's own threads.
 * A call the mount never answers holds a thread here, where the server can leave it behind.
 */
export function runNetworkFilesWorker(): void {
  const send = (reply: NetworkFileReply) =>
    new Promise<void>((resolve) => {
      // A failed send means the server is gone, and `disconnect` follows.
      process.send!(reply, undefined, undefined, () => resolve());
    });
  process.on("message", (request: NetworkFileRequest) => {
    void answer(request, send).then(
      (value) => send({ id: request.id, value }),
      (error: NodeJS.ErrnoException) =>
        send({
          id: request.id,
          error: {
            message: error.message,
            code: error.code,
            errno: error.errno,
            syscall: error.syscall,
          },
        }),
    );
  });
  // Not process.exit(), which waits for every thread, including one a stalled mount holds.
  process.on("disconnect", () => process.kill(process.pid, "SIGKILL"));
}
