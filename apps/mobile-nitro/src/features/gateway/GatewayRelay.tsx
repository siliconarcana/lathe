import { useAtomValue } from "@effect/atom-react";
import {
  RELAY_NEARLY_FULL,
  RELAY_RANGES,
  relayChart,
} from "@lathe/client-runtime/state/gateway-relay";
import type {
  UsageLimitSourceRelayHistory,
  UsageLimitSourceRelayRange,
} from "@lathe/contracts/forkUsageGateway";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { serverEnvironment } from "../../state/server.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { TROUBLE_BAR } from "./GatewayWindows.tsx";
import { type Gateway, useGatewayScreenVisible } from "./useGateway.ts";

const RANGE_OPTIONS = RELAY_RANGES.map(({ range }) => ({ value: range, label: range }));
const CHART_HEIGHT = 80;
const NO_HISTORY = Atom.make(AsyncResult.initial<UsageLimitSourceRelayHistory, never>());

/** How full the relay ran, and when it did not answer. */
export function GatewayRelaySection({ gateway }: { readonly gateway: Gateway }) {
  const theme = useTheme();
  const [range, setRange] = useState<UsageLimitSourceRelayRange>("7d");
  const visible = useGatewayScreenVisible();
  const history = useAtomValue<AsyncResult.AsyncResult<UsageLimitSourceRelayHistory, unknown>>(
    visible && gateway.connected
      ? serverEnvironment.usageLimitSourceRelayHistory({
          environmentId: gateway.environmentId,
          input: { sourceId: UsageLimitSourceId.make(gateway.view.sourceId), range },
        })
      : NO_HISTORY,
  );
  const data = AsyncResult.getOrElse(history, () => null);
  const chart = data === null ? null : relayChart(data);
  return (
    <GroupedSection title="Relay">
      <View layout={{ gap: 12, padding: 16 }}>
        <SegmentedControl options={RANGE_OPTIONS} selected={range} onSelect={setRange} compact />
        <View>
          <View layout={{ height: CHART_HEIGHT, overflow: "hidden" }}>
            {chart?.bars.map((bar) => (
              <View
                key={bar.startsAt}
                layout={{
                  position: "absolute",
                  bottom: 0,
                  left: `${bar.left * 100}%`,
                  width: `${bar.width * 100}%`,
                  height: Math.max(2, bar.height * CHART_HEIGHT),
                  paddingLeft: 0.5,
                  paddingRight: 0.5,
                }}
              >
                <View
                  layout={{ flex: 1 }}
                  style={{
                    background:
                      bar.tone === "ok"
                        ? theme.muted
                        : bar.tone === "warn"
                          ? TROUBLE_BAR.warn
                          : TROUBLE_BAR.crit,
                  }}
                />
              </View>
            ))}
            <View
              layout={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: RELAY_NEARLY_FULL * CHART_HEIGHT,
                height: 0.5,
              }}
              style={{ background: theme.tertiary }}
            />
          </View>
          <View layout={{ height: 0.5 }} style={{ background: theme.separator }} />
          <View layout={{ height: 20 }}>
            {chart?.ticks.map((tick) => (
              <View
                key={tick.at}
                layout={{ position: "absolute", top: 4, left: `${tick.position * 100}%` }}
              >
                <Text fontSize={12} color={theme.muted} iosRenderer="core-text" numberOfLines={1}>
                  {tick.label}
                </Text>
              </View>
            ))}
          </View>
        </View>
        <Text fontSize={13} color={theme.muted} numberOfLines={0}>
          {chart !== null
            ? `${chart.measure}. ${chart.summary}`
            : history._tag === "Failure"
              ? "The relay's history could not be loaded."
              : gateway.connected
                ? "Loading the relay's history…"
                : `Connect to ${gateway.environmentLabel} to load the relay's history.`}
        </Text>
      </View>
    </GroupedSection>
  );
}
