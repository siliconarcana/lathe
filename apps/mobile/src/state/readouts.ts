import type { EnvironmentId, ThreadId } from "@lathe/contracts/baseSchemas";
import type { Readout } from "@lathe/contracts/readout";
import { createReadoutEnvironmentAtoms } from "@lathe/client-runtime/state/readouts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentServerConfig } from "./entities";
import { useEnvironmentQuery } from "./query";

/** Fork: readouts. Running readouts stream outside the thread projection. */
export const readoutEnvironment = createReadoutEnvironmentAtoms(connectionAtomRuntime);

const NO_READOUTS: ReadonlyArray<Readout> = [];

/**
 * A thread's running readouts, oldest first; empty while loading, when the server has none, or
 * while `enabled` is false, which drops the subscription so a hidden screen takes no frames.
 */
export function useThreadReadouts(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
  enabled = true,
): ReadonlyArray<Readout> {
  const supported =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.readouts === true;
  const query = useEnvironmentQuery(
    enabled && supported && environmentId !== null && threadId !== null
      ? readoutEnvironment.threadReadouts({ environmentId, input: { threadId } })
      : null,
  );
  return query.data ?? NO_READOUTS;
}
