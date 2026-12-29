import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@lathe/contracts/baseSchemas";
import type { Readout } from "@lathe/contracts/readout";
import { createReadoutEnvironmentAtoms } from "@lathe/client-runtime/state/readouts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";
import { serverEnvironment } from "./server";

/** Fork: readouts. Running readouts stream outside the thread projection. */
const readoutEnvironment = createReadoutEnvironmentAtoms(connectionAtomRuntime);

const NO_READOUTS: ReadonlyArray<Readout> = [];

/** A thread's running readouts, oldest first; empty while loading or when the server has none. */
export function useThreadReadouts(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): ReadonlyArray<Readout> {
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const supported = config?.environment.capabilities.readouts === true;
  const query = useEnvironmentQuery(
    supported && environmentId !== null && threadId !== null
      ? readoutEnvironment.threadReadouts({ environmentId, input: { threadId } })
      : null,
  );
  return query.data ?? NO_READOUTS;
}
