import { expect, it } from "@effect/vitest";
import { EnvironmentId } from "@lathe/contracts/baseSchemas";
import type { DesktopSshEnvironmentTarget } from "@lathe/contracts/ipc";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import { makeFakePlatform } from "../../testkit/FakePlatform.ts";
import { SshConnectionProfile, BearerConnectionCredential } from "./catalog.ts";
import { SshConnectionTarget } from "./model.ts";
import * as ConnectionDriver from "./driver.ts";
import * as EnvironmentRegistry from "./registry.ts";

const SSH_TARGET: DesktopSshEnvironmentTarget = {
  alias: "test",
  hostname: "test.example.test",
  username: "developer",
  port: 22,
};
const SSH_CONNECTION = new SshConnectionTarget({
  environmentId: EnvironmentId.make("environment-ssh"),
  label: "SSH environment",
  connectionId: "ssh-connection",
});
const SSH_PROFILE = new SshConnectionProfile({
  connectionId: SSH_CONNECTION.connectionId,
  environmentId: SSH_CONNECTION.environmentId,
  label: SSH_CONNECTION.label,
  target: SSH_TARGET,
});

it.effect("switching an SSH environment off forgets its stored bearer", () =>
  Effect.gen(function* () {
    const platform = yield* makeFakePlatform({ initialNetworkStatus: "offline" });
    const { storage } = platform;
    storage.targetsByEnv.set(SSH_CONNECTION.environmentId, [SSH_CONNECTION]);
    storage.profiles.set(SSH_CONNECTION.connectionId, SSH_PROFILE);
    storage.credentials.set(
      SSH_CONNECTION.connectionId,
      new BearerConnectionCredential({ token: "ssh-bearer" }),
    );
    const layer = EnvironmentRegistry.layer.pipe(
      Layer.provide(platform.makeLayer()),
      Layer.provide(
        Layer.succeed(ConnectionDriver.ConnectionDriver, {
          connect: () => Effect.never,
          preflight: () => Effect.succeed("unchecked" as const),
          checkHost: () => Effect.succeed("unchecked" as const),
        }),
      ),
    );
    yield* Effect.gen(function* () {
      const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
      yield* registry.start;
      yield* registry.setEnabled(SSH_CONNECTION.environmentId, false);
      expect(storage.credentials.has(SSH_CONNECTION.connectionId)).toBe(false);
      expect(storage.profiles.has(SSH_CONNECTION.connectionId)).toBe(true);
    }).pipe(Effect.provide(layer));
  }),
);
