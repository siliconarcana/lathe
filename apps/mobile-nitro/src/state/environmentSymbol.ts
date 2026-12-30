import { useAtomValue } from "@effect/atom-react";
import { environmentSymbol } from "@lathe/client-runtime/machine-symbols";
import type { EnvironmentId } from "@lathe/contracts/baseSchemas";

import { environmentPresentations } from "./environments.ts";

/** The machine icon of an environment, for every menu that lists environments. */
export function useEnvironmentSymbol() {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  return (environmentId: EnvironmentId) => environmentSymbol(presentations, environmentId);
}
