import type { ProviderDriverKind } from "@lathe/contracts/providerInstance";

import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/**
 * Fork-only: who a gateway row belongs to, in the room a narrow card leaves.
 * The provider's icon says which service, and hovering shows the whole account id.
 */
export function ProxyAccountIdentity({
  id,
  name,
  driver,
}: {
  readonly id: string;
  readonly name: string;
  readonly driver: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span className="flex min-w-0 items-center gap-1.5" aria-label={id} tabIndex={0} />}
      >
        <ProviderInstanceIcon
          driverKind={driver as ProviderDriverKind}
          displayName={id}
          indicatorBackground="var(--popover)"
          className="size-4"
          iconClassName="size-3.5 text-foreground/80"
        />
        <span className="truncate font-medium text-foreground">{name}</span>
      </TooltipTrigger>
      <TooltipPopup side="top">{id}</TooltipPopup>
    </Tooltip>
  );
}
