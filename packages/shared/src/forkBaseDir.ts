// oxlint-disable effecttsgo/node-builtin-import -- synchronous so every resolver can swap one line.
/**
 * Fork-only, Node only: the web bundle must not import it. An existing pre-rename `.t3f` stays in
 * use until moved, because running servers, pinned runtimes and SSH launches point into it. The
 * fallback is deprecated: servers on a real `.t3f` warn at startup, and a later release drops it.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { FORK_IDENTITY } from "./forkIdentity.ts";

/** The base directory name to use under `parent` (a home directory or worktree). */
export const forkBaseDirName = (parent: string): string =>
  !NodeFS.existsSync(NodePath.join(parent, FORK_IDENTITY.baseDirName)) &&
  NodeFS.existsSync(NodePath.join(parent, FORK_IDENTITY.legacyBaseDirName))
    ? FORK_IDENTITY.legacyBaseDirName
    : FORK_IDENTITY.baseDirName;

/**
 * The same rule as a POSIX shell expression for `$HOME`, for scripts that
 * resolve the base directory on another host (SSH remotes, WSL distros). It
 * expands to the directory's absolute path. Evaluate it inside double quotes,
 * and before anything creates `$HOME/.lathe`, or a pre-rename `.t3f` loses.
 */
export const FORK_HOME_SHELL = `$(if [ ! -e "$HOME/${FORK_IDENTITY.baseDirName}" ] && [ -d "$HOME/${FORK_IDENTITY.legacyBaseDirName}" ]; then printf %s "$HOME/${FORK_IDENTITY.legacyBaseDirName}"; else printf %s "$HOME/${FORK_IDENTITY.baseDirName}"; fi)`;

/**
 * The deprecation warning for a server whose base directory is a real pre-rename `.t3f`, or
 * undefined. A `.t3f` symlink left behind by the move resolves to `.lathe` and is fine.
 */
export const forkLegacyBaseDirWarning = (baseDir: string): string | undefined => {
  if (NodePath.basename(baseDir) !== FORK_IDENTITY.legacyBaseDirName) return undefined;
  let isRealDirectory: boolean;
  try {
    isRealDirectory = NodeFS.lstatSync(baseDir).isDirectory();
  } catch {
    return undefined;
  }
  if (!isRealDirectory) return undefined;
  const parent = NodePath.dirname(baseDir);
  const target = NodePath.join(parent, FORK_IDENTITY.baseDirName);
  return (
    `${baseDir} is deprecated and support for it will be removed. With every ${FORK_IDENTITY.productBaseName} ` +
    `server on this machine stopped, run: mv ${baseDir} ${target} && ln -s ${FORK_IDENTITY.baseDirName} ${baseDir}`
  );
};
