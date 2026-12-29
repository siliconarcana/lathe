import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@lathe/contracts/baseSchemas";

import { ListRow } from "../../components/ui/ListRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { useGateway } from "./useGateway";

/** Opens the Iris screen from Usage, saying in a line whether it needs a look. */
export function GatewayUsageRow(props: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
}) {
  const navigation = useNavigation();
  const gateway = useGateway({ selectedEnvironmentIds: props.selectedEnvironmentIds });
  if (!gateway) return null;
  const { view } = gateway;
  return (
    <SettingsSection>
      <ListRow
        icon={view.summaryTone === "muted" ? "server.rack" : "exclamationmark.triangle"}
        label={view.label}
        description={view.summary}
        onPress={() => navigation.navigate("SettingsGateway", { target: gateway.target })}
      />
    </SettingsSection>
  );
}
