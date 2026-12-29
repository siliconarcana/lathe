// oxlint-disable effecttsgo/node-builtin-import -- This platform boundary asks the OS which apps handle web links with Node.

import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { SystemBrowser } from "@lathe/contracts/ipc";
import * as HostProcess from "@lathe/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Electron from "electron";

import {
  type InstalledBrowser,
  parseDesktopEntryName,
  parseGioMimeHandlers,
  parseMacHandlers,
  parseRegQuery,
  parseStartMenuInternet,
} from "./SystemBrowserHandlers.ts";

const LOOKUP_TIMEOUT_MS = 3_000;

function run(command: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      command,
      args,
      { timeout: LOOKUP_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

// LaunchServices through JXA, so no native module is needed.
const MAC_LOOKUP_SCRIPT = `
ObjC.import("AppKit");
function run() {
  const workspace = $.NSWorkspace.sharedWorkspace;
  const probe = $.NSURL.URLWithString("https://example.com");
  const preferred = workspace.URLForApplicationToOpenURL(probe);
  const preferredPath = preferred.isNil() ? "" : String(preferred.path.js);
  const urls = workspace.URLsForApplicationsToOpenURL(probe);
  const files = $.NSFileManager.defaultManager;
  const handlers = [];
  const iconOf = (path) => {
    try {
      const icon = workspace.iconForFile(path);
      icon.size = $.NSMakeSize(16, 16);
      const image = icon.CGImageForProposedRectContextHints(null, $(), $({}));
      const png = $.NSBitmapImageRep.alloc
        .initWithCGImage(image)
        .representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
      return String(png.base64EncodedStringWithOptions(0).js);
    } catch {
      return "";
    }
  };
  for (let i = 0; i < urls.count; i++) {
    const url = urls.objectAtIndex(i);
    const path = String(url.path.js);
    const bundle = $.NSBundle.bundleWithURL(url);
    handlers.push({
      path,
      bundleId:
        bundle.isNil() || bundle.bundleIdentifier.isNil() ? "" : String(bundle.bundleIdentifier.js),
      name: String(files.displayNameAtPath(path).js).replace(/\\.app$/, ""),
      isDefault: path === preferredPath,
      icon: iconOf(path),
    });
  }
  return JSON.stringify(handlers);
}`;

async function listMacBrowsers(ownExecutablePath: string): Promise<readonly InstalledBrowser[]> {
  const output = await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", MAC_LOOKUP_SCRIPT]);
  return parseMacHandlers(output.trim(), ownExecutablePath);
}

function xdgApplicationDirs(env: NodeJS.ProcessEnv, home: string): readonly string[] {
  const dataHome = env.XDG_DATA_HOME || NodePath.join(home, ".local/share");
  const dataDirs = (env.XDG_DATA_DIRS || "/usr/local/share:/usr/share")
    .split(":")
    .filter((dir) => dir !== "");
  return [dataHome, ...dataDirs].map((dir) => NodePath.join(dir, "applications"));
}

async function readDesktopEntry(
  dirs: readonly string[],
  id: string,
): Promise<{ path: string; name: string } | null | undefined> {
  for (const dir of dirs) {
    const path = NodePath.join(dir, id);
    const contents = await NodeFSP.readFile(path, "utf8").catch(() => undefined);
    if (contents === undefined) continue;
    // The first entry found shadows later ones, hidden or not.
    const name = parseDesktopEntryName(contents);
    return name === undefined ? null : { path, name };
  }
  return undefined;
}

// The shared MIME database, read and launched through gio.
async function listLinuxBrowsers(
  applicationDirs: readonly string[],
): Promise<readonly InstalledBrowser[]> {
  const { defaultId, ids } = parseGioMimeHandlers(
    await run("gio", ["mime", "x-scheme-handler/https"]),
  );
  const browsers: InstalledBrowser[] = [];
  for (const id of ids) {
    const entry = await readDesktopEntry(applicationDirs, id);
    if (!entry) continue;
    browsers.push({
      id: entry.path,
      name: entry.name,
      isDefault: id === defaultId,
      launch: { command: "gio", args: ["launch", entry.path] },
    });
  }
  return browsers;
}

// The StartMenuInternet registrations Windows Settings offers as default browsers.
async function listWindowsBrowsers(
  ownExecutablePath: string,
): Promise<readonly InstalledBrowser[]> {
  const query = (root: string) =>
    run("reg", ["query", `${root}\\SOFTWARE\\Clients\\StartMenuInternet`, "/s"]).catch(() => "");
  const [user, machine, choice] = await Promise.all([
    query("HKCU"),
    query("HKLM"),
    run("reg", [
      "query",
      "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice",
      "/v",
      "ProgId",
    ]).catch(() => ""),
  ]);
  const defaultProgId = parseRegQuery(choice)[0]?.values.get("ProgId");
  return parseStartMenuInternet(
    [...parseRegQuery(user), ...parseRegQuery(machine)],
    defaultProgId,
    ownExecutablePath,
  );
}

async function iconDataUrl(browser: InstalledBrowser): Promise<string | undefined> {
  if (browser.iconImage !== undefined) return browser.iconImage;
  const path = browser.iconPath;
  if (path === undefined) return undefined;
  try {
    const icon = await Electron.app.getFileIcon(path, { size: "normal" });
    return icon.isEmpty() ? undefined : icon.toDataURL();
  } catch {
    return undefined;
  }
}

function launch(
  platform: NodeJS.Platform,
  browser: InstalledBrowser,
  url: string,
): Promise<boolean> {
  const args = [...browser.launch.args, url];
  if (platform !== "win32") {
    return run(browser.launch.command, args).then(
      () => true,
      () => false,
    );
  }
  // A browser executable keeps running, so launch it detached instead of waiting for it.
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn(browser.launch.command, args, {
      detached: true,
      stdio: "ignore",
    });
    child.once("error", () => resolve(false));
    child.once("spawn", () => {
      child.unref();
      resolve(true);
    });
  });
}

export class SystemBrowsers extends Context.Service<
  SystemBrowsers,
  {
    /** Apps the OS lists as handlers for https links, in the OS's order. */
    readonly list: Effect.Effect<readonly SystemBrowser[]>;
    /** Opens a web URL in a browser from `list`; false for any other id or a failed launch. */
    readonly open: (url: string, browserId: string) => Effect.Effect<boolean>;
  }
>()("@lathe/desktop/electron/SystemBrowsers") {}

const make = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const ownExecutablePath = yield* HostProcess.ExecutablePath;
  const lookup = Effect.promise(() =>
    (platform === "darwin"
      ? listMacBrowsers(ownExecutablePath)
      : platform === "win32"
        ? listWindowsBrowsers(ownExecutablePath)
        : listLinuxBrowsers(xdgApplicationDirs(env, home))
    ).catch((): readonly InstalledBrowser[] => []),
  );
  const [installed, invalidate] = yield* Effect.cachedInvalidateWithTTL(lookup, () => "1 minute");
  const icons = new Map<string, Promise<string | undefined>>();
  const iconFor = (browser: InstalledBrowser) => {
    let icon = icons.get(browser.id);
    if (!icon) {
      icon = iconDataUrl(browser);
      icons.set(browser.id, icon);
    }
    return icon;
  };

  return SystemBrowsers.of({
    list: Effect.gen(function* () {
      const browsers = yield* installed;
      return yield* Effect.forEach(
        browsers,
        (browser) =>
          Effect.promise(() => iconFor(browser)).pipe(
            Effect.map((iconImage): SystemBrowser => ({
              id: browser.id,
              name: browser.name,
              isDefault: browser.isDefault,
              ...(iconImage === undefined ? {} : { iconImage }),
            })),
          ),
        { concurrency: 4 },
      );
    }).pipe(Effect.withSpan("SystemBrowsers.list")),
    open: Effect.fn("SystemBrowsers.open")(function* (url, browserId) {
      const find = (browsers: readonly InstalledBrowser[]) =>
        browsers.find((candidate) => candidate.id === browserId);
      // A browser installed since the last lookup is not in the cached list yet.
      const browser =
        find(yield* installed) ?? find(yield* invalidate.pipe(Effect.andThen(installed)));
      if (!browser) return false;
      return yield* Effect.promise(() => launch(platform, browser, url));
    }),
  });
});

export const layer = Layer.effect(SystemBrowsers, make);
