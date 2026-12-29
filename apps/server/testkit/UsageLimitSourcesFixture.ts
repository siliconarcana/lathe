import {
  UsageLimitSourceError,
  type UsageLimitSourceSnapshot,
} from "@lathe/contracts/providerUsageLimits";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as UsageLimitSources from "../src/usage/UsageLimitSources.ts";

const refuse = () => Effect.fail(new UsageLimitSourceError({ detail: "No gateway to command." }));

/** Usage limit sources that hold still at `snapshots` and refuse every command. */
export const layerUsageLimitSources = (snapshots: ReadonlyArray<UsageLimitSourceSnapshot> = []) =>
  Layer.succeed(
    UsageLimitSources.UsageLimitSources,
    UsageLimitSources.UsageLimitSources.of({
      current: Effect.succeed(snapshots),
      streamChanges: Stream.make(snapshots),
      refresh: Effect.void,
      watch: Effect.void,
      auth: refuse,
      accountLogin: refuse,
      accountControl: refuse,
      relayHistory: refuse,
      consumeResetCredit: refuse,
    }),
  );
