// oxlint-disable effecttsgo/node-builtin-import -- checks the tracked icon files on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  LATHE_WORDMARK_CARET_PATH,
  LATHE_WORDMARK_GLYPHS,
  LATHE_WORDMARK_TIP_PATH,
} from "@lathe/shared/forkBrandMark";
import { FORK_IDENTITY } from "@lathe/shared/forkIdentity";
import { describe, expect, it } from "vite-plus/test";

import { BRAND_ASSET_PATHS } from "./brand-assets.ts";
import { forkBrandAssetPaths } from "./forkBrandAssets.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "..", "..");

describe("forkBrandAssetPaths", () => {
  it.each([
    "apps/web/src/components/wrapped/scene.ts",
    "apps/mobile/src/features/wrapped/WrappedHorizonVisuals.tsx",
    "apps/mobile-nitro/src/features/wrapped/WrappedScreen.tsx",
    "infra/status/src/html.ts",
  ])("draws the shared Lathe mark in %s", (file) => {
    const source = NodeFS.readFileSync(NodePath.join(repoRoot, file), "utf8");
    expect(source).toContain("forkBrandMark");
    expect(source).not.toContain("M33.4509 93V47.56");
  });

  it("moves upstream asset paths under the fork's icon directory", () => {
    expect(
      forkBrandAssetPaths({
        project: "assets/prod/app-icon.icon",
        favicon: "assets/dev/blueprint-web-favicon.ico",
      }),
    ).toEqual({
      project: `${FORK_IDENTITY.assetsDir}/prod/app-icon.icon`,
      favicon: `${FORK_IDENTITY.assetsDir}/dev/blueprint-web-favicon.ico`,
    });
  });

  it.each([
    ["logo.svg", `${FORK_IDENTITY.assetsDir}/prod/logo.svg`],
    ["favicon.ico", BRAND_ASSET_PATHS.productionWebFaviconIco],
    ["apple-touch-icon.png", BRAND_ASSET_PATHS.productionWebAppleTouchIconPng],
  ])("serves the fork's %s in the docs", (name, source) => {
    const asset = NodeFS.readFileSync(NodePath.join(repoRoot, "apps/docs/public", name));
    expect(asset.equals(NodeFS.readFileSync(NodePath.join(repoRoot, source)))).toBe(true);
  });

  it.each([
    [
      "ios/ReactNitroWidgets/Assets.xcassets/LatheMark.imageset/LatheMark.svg",
      "assets/widget/LatheMark.svg",
    ],
    [
      "android/app/src/main/res/drawable/agent_activity_mark.xml",
      "modules/lathe-agent-notifications/android/src/main/res/drawable/agent_activity_mark.xml",
    ],
    [
      "android/app/src/main/res/drawable-nodpi/ic_launcher_foreground.png",
      "assets/android-icon-foreground.png",
    ],
  ])("keeps Nitro's %s aligned with the mobile mark", (target, source) => {
    const asset = NodeFS.readFileSync(NodePath.join(repoRoot, "apps/mobile-nitro", target));
    expect(asset.equals(NodeFS.readFileSync(NodePath.join(repoRoot, "apps/mobile", source)))).toBe(
      true,
    );
  });

  it.each([
    [
      "ios/ReactNitro/Assets.xcassets/LatheWordmark.imageset/wordmark.svg",
      "ios/HybridNavigationBarItems.swift",
    ],
    [
      "android/app/src/main/res/drawable/ic_lathe_wordmark.xml",
      "android/src/main/java/com/margelo/nitro/app/latheuikit/HybridNavigationBarItems.kt",
    ],
  ])("draws the full Lathe wordmark in Nitro's %s without a separate suffix", (asset, header) => {
    const nitro = NodePath.join(repoRoot, "apps/mobile-nitro");
    const vector = NodeFS.readFileSync(NodePath.join(nitro, asset), "utf8");
    for (const path of [
      LATHE_WORDMARK_CARET_PATH,
      LATHE_WORDMARK_TIP_PATH,
      ...LATHE_WORDMARK_GLYPHS.map((glyph) => glyph.d),
    ]) {
      expect(vector).toContain(path);
    }
    const source = NodeFS.readFileSync(NodePath.join(nitro, "Modules/LatheUIKit", header), "utf8");
    expect(source).not.toMatch(/(?:string:|text =) "Code"/);
  });

  it("uses the fork's caret and tip in the Nitro app icon", () => {
    const icon = NodePath.join(repoRoot, "apps/mobile-nitro/ios/ReactNitro/AppIcon.icon");
    const manifest = NodeFS.readFileSync(NodePath.join(icon, "icon.json"), "utf8");
    for (const name of ["caret.svg", "tip.svg"]) {
      expect(manifest).toContain(name);
      const source = NodePath.join(
        repoRoot,
        FORK_IDENTITY.assetsDir,
        "prod/app-icon.icon/Assets",
        name,
      );
      expect(NodeFS.readFileSync(NodePath.join(icon, "Assets", name))).toEqual(
        NodeFS.readFileSync(source),
      );
    }
  });

  it("finds every brand asset the build reads in the fork's icon directory", () => {
    const missing = Object.values(BRAND_ASSET_PATHS).filter(
      (relativePath) =>
        !relativePath.startsWith(`${FORK_IDENTITY.assetsDir}/`) ||
        !NodeFS.existsSync(NodePath.join(repoRoot, relativePath)),
    );
    expect(missing).toEqual([]);
  });
});
