import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";

import * as ServerConfig from "../config.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as GitWorkflowService from "./GitWorkflowService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";

const layer = GitWorkflowService.layerGitOnly.pipe(
  Layer.provide(VcsDriverRegistry.layer),
  Layer.provideMerge(GitVcsDriver.layer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "lathe-ref-named-" }).pipe(
      Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("GitWorkflowService", (it) => {
  it.effect(
    "counts source bytes at the selected commit within the project, excluding dependencies and generated files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "lathe-languages-" });
        const driver = yield* GitVcsDriver.GitVcsDriver;
        const git = (args: string[]) => driver.execute({ operation: "test.setupRepo", cwd, args });
        yield* git(["init", "-b", "main"]);
        yield* fs.makeDirectory(`${cwd}/app/vendor`, { recursive: true });
        for (const [path, source] of Object.entries({
          ".gitattributes": "app/api.ts linguist-generated\napp/bundle.js linguist-vendored=true\n",
          "outside.go": "package main",
          "app/main.rs": "// Rust\n",
          "app/stub.rs.in": "//",
          "app/plot.r": "# R",
          "app/a b.ts": "//é",
          "app/view.tsx": "hi",
          "app/api.ts": "generated",
          "app/bundle.js": "vendored",
          "app/vendor/file.go": "dependency",
          "app/output.min.js": "minified",
          "app/README.md": "docs",
        }))
          yield* fs.writeFileString(`${cwd}/${path}`, source);
        yield* git(["add", "."]);
        yield* git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-m", "init"]);
        const headSha = (yield* git(["rev-parse", "HEAD"])).stdout.trim();
        yield* fs.writeFileString(`${cwd}/app/main.rs`, "staged");
        yield* git(["add", "app/main.rs"]);
        const workflow = yield* GitWorkflowService.GitWorkflowService;
        assert.deepEqual(yield* workflow.languages({ cwd: `${cwd}/app`, headSha }), [
          { name: "Rust", bytes: 10, color: "#dea584" },
          { name: "TypeScript", bytes: 6, color: "#3178c6" },
          { name: "R", bytes: 3, color: "#198CE7" },
        ]);
      }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("finds a name among the refs of every namespace", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "lathe-ref-named-" });
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      for (const args of [
        ["init", "-b", "main"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
        ["update-ref", "refs/remotes/upstream/feature/topic", "HEAD"],
        ["symbolic-ref", "refs/remotes/origin/alias", "refs/heads/main"],
        ["update-ref", "refs/mirror/origin/mirrored", "HEAD"],
      ]) {
        yield* driver.execute({ operation: "test.setupRepo", cwd, args });
      }
      const found = yield* Effect.forEach(
        ["main", "feature/topic", "alias", "mirrored", "lathe/renamed", "feature/*"],
        (refName) => workflow.hasRefNamed({ cwd, refName }),
      );
      assert.deepEqual(found, [true, true, true, true, false, false]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
});
