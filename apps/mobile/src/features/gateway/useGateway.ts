import { useIsFocused } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import {
  gatewayFor,
  selectGateway,
  type Gateway,
  type GatewaySelection,
} from "@lathe/client-runtime/state/gateway-console";
import * as Atom from "effect/reactivity/Atom";
import { use } from "react";

import { useAppForeground } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

export type { Gateway };

export const hasGatewayAtom = Atom.make(
  (get) => selectGateway(get(environmentPresentations.presentationsAtom)) !== null,
).pipe(Atom.withLabel("mobile:has-iris-gateway"));

/** The user's Iris gateway, through whichever environment is signed in to it. */
export function useGateway(selection?: GatewaySelection): Gateway | null {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  return gatewayFor(presentations, useNowMinuteMs(), selection);
}

/** The screen is in front of the user, so it may hold live streams open. */
export function useGatewayScreenVisible(): boolean {
  const focused = useIsFocused();
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  return useAppForeground() && focused && tabActive;
}

/**
 * Has the server follow the gateway while the screen shows. Each change then arrives through the
 * server config, which reaches every client, so a hidden screen lets go.
 */
export function useLiveGateway(gateway: Gateway | null) {
  const visible = useGatewayScreenVisible();
  useEnvironmentQuery(
    visible && gateway?.connected
      ? serverEnvironment.usageLimitSourceWatch({
          environmentId: gateway.environmentId,
          input: {},
        })
      : null,
  );
}
