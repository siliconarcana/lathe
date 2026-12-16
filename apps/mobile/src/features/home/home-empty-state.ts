import * as Workspace from "@lathe/client-runtime/state/workspace";

import { mSource } from "gt-react-native";
import type { WorkspaceState } from "../../state/workspaceModel";

export type { HomeEmptyState } from "@lathe/client-runtime/state/workspace";

export function deriveHomeEmptyState(
  catalogState: WorkspaceState,
  projectCount: number,
  resolve = mSource,
) {
  return Workspace.deriveHomeEmptyState(catalogState, projectCount, resolve);
}
