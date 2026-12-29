import { useAtomValue } from "@effect/atom-react";
import {
  gatewayFor,
  selectGateway,
  type Gateway,
  type GatewaySelection,
} from "@lathe/client-runtime/state/gateway-console";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { useAppForeground, useIsFocused } from "../../lib/screenState.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { serverEnvironment } from "../../state/server.ts";
import { useNowMinuteMs } from "../usage/UsageLimits.tsx";

export type { Gateway };

export const hasGatewayAtom = Atom.make(
  (get) => selectGateway(get(environmentPresentations.presentationsAtom)) !== null,
).pipe(Atom.withLabel("nitro:has-iris-gateway"));

/** The user's Iris gateway, through whichever environment is signed in to it. */
export function useGateway(selection?: GatewaySelection): Gateway | null {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  return gatewayFor(presentations, useNowMinuteMs(), selection);
}

/** The screen is in front of the user, so it may hold live streams open. */
export function useGatewayScreenVisible(): boolean {
  const focused = useIsFocused();
  return useAppForeground() && focused;
}

export const GATEWAY_SCREEN_OPTIONS = { title: "Iris" } as const;

const NOT_WATCHING = Atom.make(AsyncResult.initial<never, never>());

/**
 * Has the server follow the gateway while the screen shows. Each change then arrives through the
 * server config, which reaches every client, so a hidden screen lets go.
 */
export function useLiveGateway(gateway: Gateway | null) {
  const visible = useGatewayScreenVisible();
  useAtomValue<AsyncResult.AsyncResult<never, unknown>>(
    visible && gateway?.connected
      ? serverEnvironment.usageLimitSourceWatch({
          environmentId: gateway.environmentId,
          input: {},
        })
      : NOT_WATCHING,
  );
}
