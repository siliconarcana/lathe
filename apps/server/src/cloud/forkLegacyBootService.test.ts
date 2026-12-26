import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@lathe/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, it } from "@effect/vitest";

import * as BootService from "./bootService.ts";
import { runningLauncherVersion } from "./servicePreflight.ts";

it("reads the home of a boot service installed before the Lathe rename", () => {
  expect(
    BootService.bootServiceBaseDirOf("[Service]\nEnvironment=T3CODE_HOME=/home/theo/.t3f\n"),
  ).toBe("/home/theo/.t3f");
  expect(
    BootService.bootServiceBaseDirOf(
      "<dict><key>T3CODE_HOME</key>\n<string>/Users/theo/.t3f</string></dict>",
    ),
  ).toBe("/Users/theo/.t3f");
});

it.effect.each(["lathe", "t3", "t3 (deleted)"])(
  "identifies the version of a running %s launcher",
  (name) =>
    Effect.gen(function* () {
      const version = yield* runningLauncherVersion.pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(
          FileSystem.FileSystem,
          FileSystem.makeNoop({
            readFileString: () => Effect.succeed("launcher\0__service-launcher\0"),
            readLink: () => Effect.succeed(`/home/test/runtime/versions/0.1.18/${name}`),
          }),
        ),
        Effect.provide(NodeServices.layer),
      );
      expect(version).toBe("0.1.18");
    }),
);
