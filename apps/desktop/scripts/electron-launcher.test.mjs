import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeOS from "node:os";

import { FORK_IDENTITY } from "@lathe/shared/forkIdentity";
import { afterEach, assert, describe, it, vi } from "vite-plus/test";

import { devAppPattern } from "./dev-app-cleanup.ts";
import { makeDevelopmentEnvironmentScript } from "./electron-launcher.mjs";

it
  // oxlint-disable-next-line lathe/no-global-process-runtime -- Native pgrep is unavailable on Windows.
  .skipIf(NodeOS.platform() === "win32")
  .each([
    "/tmp/lathe-feature.one/apps/desktop",
    "/tmp/lathe-feature.one [two](three)+?^${four}|back\\slash*/apps/desktop",
  ])("dev cleanup matches only the literal root argument: %s", async (desktopDir) => {
  const pattern = devAppPattern(desktopDir);
  const flag = `--lathe-dev-root=${desktopDir}`;
  const argvCases = [
    [flag],
    [flag, "main.cjs"],
    [flag.replace(".one", "Xone")],
    [`${flag}-two`],
    [`prefix${flag}`],
    [`--lathe-dev-root=/other${desktopDir}`],
  ];
  const children = [];
  try {
    for (const args of argvCases) {
      const child = NodeChildProcess.spawn(
        process.execPath,
        ["-e", "process.send('ready'); setInterval(() => {}, 1000)", "--", ...args],
        { stdio: ["ignore", "ignore", "inherit", "ipc"] },
      );
      children.push(child);
      await Promise.race([
        NodeEvents.once(child, "message"),
        NodeEvents.once(child, "exit").then(() => {
          throw new Error("Fixture exited before readiness");
        }),
      ]);
    }
    // Use the native ERE engine, but never execute the launcher's signal-producing command.
    const result = NodeChildProcess.spawnSync(
      "pgrep",
      ["-P", String(process.pid), "-f", "--", pattern],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    const matches = result.stdout.trim().split(/\s+/).map(Number);
    assert.sameMembers(
      matches,
      children.slice(0, 2).map((child) => child.pid),
    );
  } finally {
    await Promise.all(
      children.map(async (child) => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const exited = NodeEvents.once(child, "exit");
        child.kill("SIGTERM");
        await exited;
      }),
    );
  }
});

// Fork: the launcher mirrors FORK_IDENTITY by hand because it cannot import
// TypeScript. Upstream's identity would share macOS permission records and URL
// schemes with upstream's own dev builds.
describe("electron launcher fork identity", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const loadLauncher = async (devServerUrl) => {
    vi.stubEnv("VITE_DEV_SERVER_URL", devServerUrl);
    vi.resetModules();
    return import("./electron-launcher.mjs");
  };

  it("brands development bundles with the fork's dev identity", async () => {
    const launcher = await loadLauncher("http://127.0.0.1:5733");
    const values = launcher.resolveMacBundleInfoPlistStrings("Launcher");

    assert.equal(values.CFBundleDisplayName, `${FORK_IDENTITY.productBaseName} (Dev)`);
    assert.match(
      values.CFBundleIdentifier,
      new RegExp(`^${FORK_IDENTITY.desktop.development.appId.replaceAll(".", "\\.")}\\.[a-z0-9]+$`),
    );
  });

  it("brands production bundles with the fork's production identity", async () => {
    const launcher = await loadLauncher("");
    const values = launcher.resolveMacBundleInfoPlistStrings("Launcher");

    assert.equal(values.CFBundleDisplayName, `${FORK_IDENTITY.productBaseName} (Beta)`);
    assert.equal(values.CFBundleIdentifier, FORK_IDENTITY.desktop.production.appId);
  });
});

it("dev environment script carries the desktop user data override into link cold starts", () => {
  const script = makeDevelopmentEnvironmentScript({
    VITE_DEV_SERVER_URL: "http://127.0.0.1:5733",
    LATHE_DESKTOP_USER_DATA_DIR: "/tmp/side-by-side-profile",
  });
  assert.include(
    script,
    `if [ -z "\${LATHE_DESKTOP_USER_DATA_DIR:-}" ]; then export LATHE_DESKTOP_USER_DATA_DIR='/tmp/side-by-side-profile'; fi`,
  );
});
