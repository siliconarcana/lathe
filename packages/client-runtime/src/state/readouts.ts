import type { Readout } from "@lathe/contracts/readout";
import { WS_METHODS } from "@lathe/contracts/rpc";
import type * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { applyReadoutFrame } from "../readout/readoutFrames.ts";
import { createEnvironmentRpcSubscriptionAtomFamily } from "./runtime.ts";

const NO_READOUTS: ReadonlyArray<Readout> = [];

/** Fork: readouts. Live values stream outside the thread projection, so ticks never re-render the timeline. */
export function createReadoutEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** A thread's running readouts, oldest first, while something reads them. */
    threadReadouts: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:readouts",
      tag: WS_METHODS.readoutsSubscribe,
      idleTtlMs: 0,
      transform: (frames) =>
        frames.pipe(
          Stream.scan(() => NO_READOUTS, applyReadoutFrame),
          Stream.changesWith(Object.is),
        ),
    }),
  };
}
