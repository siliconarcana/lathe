import { expect, it } from "vite-plus/test";

import { makeNetworkMountOf, parseLinuxMounts, parseMacosMounts } from "./networkMounts.ts";

it("finds the network drives in macOS's mount table", () => {
  const networkMountOf = makeNetworkMountOf(
    parseMacosMounts(
      [
        "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)",
        "/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled, nobrowse, protect, root data)",
        "map auto_home on /System/Volumes/Data/home (autofs, automounted, nobrowse)",
        "map auto_direct on /Users/me/Code (autofs, nosuid, automounted, nobrowse)",
        "nas.example:/fast/code on /Users/me/Code (nfs, nodev, nosuid, automounted, nobrowse)",
        "//me@nas.example/Media (old) on /Volumes/Media (old) (smbfs, nodev, nosuid, mounted by me)",
        "/dev/disk5s1 on /Volumes/USB (exfat, local, nodev, nosuid, noowners)",
        "",
      ].join("\n"),
    ),
    "darwin",
  );
  expect(networkMountOf("/Users/me/Code/lathe/.git")).toBe("/Users/me/Code");
  expect(networkMountOf("/Volumes/Media (old)")).toBe("/Volumes/Media (old)");
  // One folder, as macOS also names it.
  expect(networkMountOf("/users/me/code/lathe")).toBe("/Users/me/Code");
  expect(networkMountOf("/System/Volumes/Data/Users/me/Code/lathe")).toBe("/Users/me/Code");
  expect(networkMountOf("/Users/me/Codex")).toBeUndefined();
  expect(networkMountOf("/System/Volumes/Data/home")).toBeUndefined();
  expect(networkMountOf("/Volumes/USB/a")).toBeUndefined();
});

it("finds the network drives in Linux's mount table, and the disk mounted over one", () => {
  const networkMountOf = makeNetworkMountOf(
    parseLinuxMounts(
      [
        "22 1 0:21 / / rw,relatime shared:1 - ext4 /dev/sda1 rw",
        "30 22 0:27 / /proc/sys/fs/binfmt_misc rw shared:13 - autofs systemd-1 rw,fd=29",
        "36 22 0:52 / /mnt/my\\040code rw,relatime shared:2 master:1 - nfs4 nas:/code rw,vers=4.2",
        "37 36 8:2 / /mnt/my\\040code/scratch rw - xfs /dev/sdb1 rw",
        "38 22 0:53 / /mnt/c rw - 9p C:\\134 rw",
        "39 22 0:54 / /srv rw - nfs nas:/srv rw",
        "40 39 8:3 / /srv rw - ext4 /dev/sdc1 rw",
        "41 22 0:55 / /net rw - autofs /etc/auto.net rw",
        "42 41 0:56 / /net/nas/code rw - nfs4 nas:/code rw",
        "43 22 0:57 / /mnt/remote rw - fuse.sshfs me@host: rw",
        "",
      ].join("\n"),
    ),
    "linux",
  );
  expect(networkMountOf("/mnt/my code/a")).toBe("/mnt/my code");
  expect(networkMountOf("/mnt/remote")).toBe("/mnt/remote");
  // Each server below an automounter can stall by itself.
  expect(networkMountOf("/net/nas/code/a")).toBe("/net/nas/code");
  expect(networkMountOf("/net/other")).toBe("/net");
  for (const path of ["/mnt/c/a", "/srv/a", "/proc/sys/fs/binfmt_misc", "/MNT/remote"]) {
    expect(networkMountOf(path)).toBeUndefined();
  }
});
