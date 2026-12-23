// oxlint-disable effecttsgo/node-builtin-import -- the mount table is read before any file system call can be trusted.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeUtil from "node:util";

// Linux does not say which file systems are remote. A FUSE one (`fuse.sshfs`) is a program, which can
// stop answering whatever is behind it. `autofs` counts: touching one mounts what is
// behind it. WSL's drive mounts (9p) are left out, since the drive is on this machine.
const LINUX_NETWORK_FILE_SYSTEMS = new Set([
  "afs",
  "autofs",
  "beegfs",
  "ceph",
  "cifs",
  "davfs",
  "glusterfs",
  "lustre",
  "nfs",
  "nfs4",
  "smb3",
]);

/** A mounted file system, and whether its files are on another machine. */
export interface MountEntry {
  readonly path: string;
  readonly network: boolean;
}

/** `/sbin/mount`: `server:/export on /Users/me/Code (nfs, nodev, automounted)`. */
export const parseMacosMounts = (output: string): ReadonlyArray<MountEntry> =>
  output.split("\n").flatMap((line) => {
    const match = /^.* on (\/.*) \(([^()]*)\)$/.exec(line);
    if (match === null) return [];
    const path = match[1]!;
    // The kernel flags every file system stored on this Mac as `local`. Every Mac also has the
    // automounter's empty home folder, which is not a drive.
    const local = match[2]!.split(", ").includes("local") || path === "/System/Volumes/Data/home";
    return [{ path, network: !local }];
  });

/** `/proc/self/mountinfo`: `36 35 98:0 /root /mnt/point rw - nfs4 server:/export rw`. */
export const parseLinuxMounts = (mountinfo: string): ReadonlyArray<MountEntry> =>
  mountinfo.split("\n").flatMap((line) => {
    const [mount, source] = line.split(" - ");
    const path = mount?.split(" ")[4];
    const type = source?.split(" ")[0];
    if (path === undefined || type === undefined) return [];
    return [
      {
        path: path.replace(/\\([0-7]{3})/g, (_, octal: string) =>
          String.fromCharCode(Number.parseInt(octal, 8)),
        ),
        // systemd puts an automount of its own below /proc on most machines.
        network:
          (LINUX_NETWORK_FILE_SYSTEMS.has(type) || type.startsWith("fuse.")) &&
          !path.startsWith("/proc/"),
      },
    ];
  });

/**
 * The network mount `path` is on: the innermost one, since each can stall by itself. A later mount
 * at the same place covers an earlier one. A disk mounted inside one is still reached through it.
 */
export const makeNetworkMountOf = (
  mounts: ReadonlyArray<MountEntry>,
  platform: NodeJS.Platform,
): ((path: string) => string | undefined) => {
  // macOS ignores case, and names one folder both with and without its data volume.
  const keyOf = (path: string) =>
    platform === "darwin"
      ? path
          .replace(/^\/System\/Volumes\/Data(?=\/)/, "")
          .toLowerCase()
          .normalize()
      : path;
  const byKey = new Map(mounts.map((mount) => [keyOf(mount.path), mount]));
  const network = [...byKey].flatMap(([key, mount]) =>
    mount.network ? [{ path: mount.path, key, prefix: key === "/" ? key : `${key}/` }] : [],
  );
  return (path) => {
    const key = keyOf(path);
    let found: (typeof network)[number] | undefined;
    for (const mount of network) {
      const contains = key === mount.key || key.startsWith(mount.prefix);
      if (contains && mount.key.length >= (found?.key.length ?? 0)) found = mount;
    }
    return found?.path;
  };
};

/** Reads the kernel's mount table, which answers while the mounts themselves do not. */
export const readMounts = async (platform: NodeJS.Platform): Promise<ReadonlyArray<MountEntry>> => {
  if (platform === "linux") {
    return parseLinuxMounts(await NodeFSP.readFile("/proc/self/mountinfo", "utf8"));
  }
  if (platform !== "darwin") return [];
  const { stdout } = await NodeUtil.promisify(NodeChildProcess.execFile)("/sbin/mount", [], {
    cwd: "/",
    timeout: 5_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return parseMacosMounts(stdout);
};
