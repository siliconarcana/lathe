import type { EnvironmentId } from "@lathe/contracts/baseSchemas";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";

import type { UsageRoutes } from "../../routes.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useGateway } from "./useGateway.ts";

/** Opens the Iris screen from Usage, saying in a line whether it needs a look. */
export function GatewayUsageRow(props: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
}) {
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<UsageRoutes>>();
  const gateway = useGateway({ selectedEnvironmentIds: props.selectedEnvironmentIds });
  if (!gateway) return null;
  const { view } = gateway;
  const calm = view.summaryTone === "muted";
  return (
    <View layout={{ paddingTop: 12 }}>
      <GroupedSection>
        <GroupedRow
          icon={calm ? "server.rack" : "exclamationmark.triangle"}
          {...(calm
            ? {}
            : { iconColor: view.summaryTone === "crit" ? theme.danger : theme.warningForeground })}
          title={view.label}
          subtitle={view.summary}
          chevron
          onPress={() => navigation.push("Gateway", { target: gateway.target })}
        />
      </GroupedSection>
    </View>
  );
}
