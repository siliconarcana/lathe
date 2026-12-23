# Network drives

A project can live on NFS, SMB or another network mount. When that mount's server stops
answering, the kernel holds the calling thread, sometimes forever, and nothing in the
process can take it back. One such call on the main thread stops the whole server. A few
in libuv's pool stop every other file read. `stat` often still answers from cache, so a
mount that looks healthy can hang on the first folder it opens.

## Why a process for each mount

A worker thread does not help: a Node process cannot exit while the kernel holds one of
its threads, so the server could not be restarted either. On macOS and Linux the server's
file system therefore sends folder listings, lookups and whole-file reads on a network
mount to a
[helper process](../../apps/server/src/fork/networkFiles/networkFilesWorker.ts) for that
mount and [gives up on the helper](../../apps/server/src/fork/networkFiles/NetworkFiles.ts)
when it goes silent. Other paths are read in the server. A process held by the kernel
survives SIGKILL until the mount recovers, so the number of them is capped, and recovery
is tried on the path that stalled, since other paths may still answer.

Watches on a network mount poll. Network file systems do not report changes made by other
machines, and on macOS opening a native watch blocks the main thread.

## What new code must respect

- Read through the `FileSystem` service. Code that has to hand a path to something else
  (Node's own `fs`, a native module, a child process's working folder) must ask
  [`DriveCheck`](../../apps/server/src/fork/networkFiles/driveCheck.ts) first. The server's
  spawner already does for `cwd`.
- `TimedOut` means unknown, never missing. Falling back to "not found" on any error makes
  a stalled drive look like deleted repositories, and that answer can be saved. Use
  [`orElseUnlessStalled`](../../apps/server/src/fork/networkFiles/stalls.ts) for such
  fallbacks.
- The check narrows the window and does not close it: a mount can stall between the check
  and the call. Writes, open file handles, streams built on them and native calls run in the
  server and carry that risk, so prefer whole-file reads on paths that may be on a drive.
- The process launcher is built before the application and shared with it. The network file
  system has to be provided there too, or spawns silently lose the check.
