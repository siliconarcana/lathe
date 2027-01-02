import * as NodeURL from "node:url";

import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { retain } from "alchemy/RemovalPolicy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

const ZONE = "lathe.codes";

export const StatusDeployment = Effect.gen(function* () {
  const { stage } = yield* Alchemy.Stack;
  const maintainerEmail = yield* Config.String("LATHE_STATUS_MAINTAINER_EMAIL");
  if (!/^[^@\s]+@[^@\s]+$/.test(maintainerEmail))
    return yield* Effect.die(
      new Error("Set LATHE_STATUS_MAINTAINER_EMAIL to one maintainer address."),
    );
  const suffix = stage === "prod" ? "" : `-${stage.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`;
  return {
    maintainerEmail,
    databaseName: `lathe-status${suffix}`,
    publicDomain: `status${suffix}.${ZONE}`,
    adminDomain: `status-admin${suffix}.${ZONE}`,
  };
});

export const Database = StatusDeployment.pipe(
  Effect.flatMap(({ databaseName }) =>
    Cloudflare.D1.Database("Incidents", {
      name: databaseName,
      migrations: NodeURL.fileURLToPath(new URL("../migrations", import.meta.url)),
    }).pipe(retain()),
  ),
);
