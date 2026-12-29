import type { ProviderDriverKind, ProviderInstanceId } from "@lathe/contracts/providerInstance";
import type { ServerProvider } from "@lathe/contracts/server";
import type * as Stream from "effect/Stream";
import type { ManagedServerProvider } from "@lathe/provider-core/server/snapshot";

export type ProviderSnapshotSource = {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly getSnapshot: ManagedServerProvider["getSnapshot"];
  readonly refresh: ManagedServerProvider["refresh"];
  readonly streamChanges: Stream.Stream<ServerProvider>;
};
