import {
  RELAY_NEARLY_FULL,
  RELAY_RANGES,
  relayChart,
} from "@lathe/client-runtime/state/gateway-relay";
import type { UsageLimitSourceRelayRange } from "@lathe/contracts/forkUsageGateway";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { SettingsSection } from "../settings/components/SettingsSection";
import { type Gateway, useGatewayScreenVisible } from "./useGateway";

const RANGE_OPTIONS = RELAY_RANGES.map(({ range, name }) => ({
  value: range,
  label: range,
  accessibilityLabel: name,
}));

const BAR_CLASS = {
  ok: "bg-foreground-muted",
  warn: "bg-amber-500",
  down: "bg-red-500",
} as const;

/** How full the relay ran, and when it did not answer. */
export function GatewayRelaySection({ gateway }: { readonly gateway: Gateway }) {
  const [range, setRange] = useState<UsageLimitSourceRelayRange>("7d");
  const visible = useGatewayScreenVisible();
  const history = useEnvironmentQuery(
    visible && gateway.connected
      ? serverEnvironment.usageLimitSourceRelayHistory({
          environmentId: gateway.environmentId,
          input: { sourceId: UsageLimitSourceId.make(gateway.view.sourceId), range },
        })
      : null,
  );
  const chart = history.data ? relayChart(history.data) : null;
  return (
    <SettingsSection title="Relay">
      <View className="gap-3 p-4">
        <SegmentedControl
          options={RANGE_OPTIONS}
          selected={range}
          onSelect={setRange}
          size="compact"
          variant="card"
        />
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={chart ? `${chart.measure}. ${chart.summary}` : "Relay history"}
        >
          <View className="h-20 overflow-hidden border-b border-border-subtle">
            {chart?.bars.map((bar) => (
              <View
                key={bar.startsAt}
                className="absolute bottom-0 px-[0.5px]"
                style={{
                  left: `${bar.left * 100}%`,
                  width: `${bar.width * 100}%`,
                  height: `${bar.height * 100}%`,
                  minHeight: 2,
                }}
              >
                <View className={cn("flex-1 rounded-t-[2px]", BAR_CLASS[bar.tone])} />
              </View>
            ))}
            <View
              className="absolute inset-x-0 border-t border-dashed border-foreground-tertiary"
              style={{ bottom: `${RELAY_NEARLY_FULL * 100}%` }}
            />
          </View>
          <View className="h-5">
            {chart?.ticks.map((tick) => (
              <Text
                key={tick.at}
                className="absolute top-1 text-xs tabular-nums text-foreground-muted"
                style={{ left: `${tick.position * 100}%` }}
              >
                {tick.label}
              </Text>
            ))}
          </View>
        </View>
        <Text textRole="footnote" className="text-foreground-muted">
          {chart
            ? `${chart.measure}. ${chart.summary}`
            : (history.error ??
              (gateway.connected
                ? "Loading the relay's history…"
                : `Connect to ${gateway.environmentLabel} to load the relay's history.`))}
        </Text>
      </View>
    </SettingsSection>
  );
}
