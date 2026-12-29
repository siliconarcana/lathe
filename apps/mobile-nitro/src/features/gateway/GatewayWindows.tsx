import type {
  GatewayConsoleAccount,
  GatewayStateTone,
} from "@lathe/client-runtime/state/gateway-console";
import { themeColorWithAlpha } from "@lathe/shared/mobileTheme";
import { Text, View } from "nitro-ui-renderer";

import { type Theme, useTheme } from "../../ui/theme.ts";

type Window = GatewayConsoleAccount["windows"][number];

export function stateToneColor(theme: Theme, tone: GatewayStateTone) {
  switch (tone) {
    case "live":
      return theme.online;
    case "info":
      return theme.working;
    case "warn":
      return theme.warningForeground;
    case "crit":
      return theme.danger;
    case "muted":
      return theme.muted;
  }
}

// apps/mobile's amber-500 and red-500 bars, the same in both appearances.
export const TROUBLE_BAR = { warn: "#fe9a00", crit: "#fb2c36" } as const;

export function UsageBar(props: Pick<Window, "usedPercent" | "tone">) {
  const theme = useTheme();
  const { usedPercent, tone } = props;
  return (
    <View
      layout={{ height: 6, flexDirection: "row", overflow: "hidden" }}
      style={{ background: themeColorWithAlpha(theme.foreground, 0.1), cornerRadius: 3 }}
    >
      {usedPercent > 0 ? (
        <View
          layout={{ flex: usedPercent }}
          style={{
            background: tone === "warn" || tone === "crit" ? TROUBLE_BAR[tone] : theme.muted,
            cornerRadius: 3,
          }}
        />
      ) : null}
      {usedPercent < 100 ? <View layout={{ flex: 100 - usedPercent }} /> : null}
    </View>
  );
}

/** One account's limits, a line each, with the figures in columns that align down the list. */
export function CompactWindows(props: { readonly account: GatewayConsoleAccount }) {
  const theme = useTheme();
  const { windows, noWindows, state } = props.account;
  if (noWindows !== null) {
    return (
      <Text fontSize={13} color={theme.muted} numberOfLines={0}>
        {noWindows}
      </Text>
    );
  }
  return (
    <View layout={{ gap: 6 }} style={{ opacity: state === "Paused" ? 0.5 : 1 }}>
      {windows.map((window) => (
        <View key={window.key} layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text
            fontSize={12}
            color={theme.muted}
            iosRenderer="core-text"
            numberOfLines={1}
            layout={{ width: 44 }}
          >
            {window.label}
          </Text>
          <View layout={{ flex: 1 }}>
            <UsageBar usedPercent={window.usedPercent} tone={window.tone} />
          </View>
          <Text
            fontSize={12}
            fontWeight="medium"
            color={theme.foreground}
            textAlign="end"
            iosRenderer="core-text"
            numberOfLines={1}
            layout={{ width: 38 }}
          >
            {`${window.usedPercent}%`}
          </Text>
          <Text
            fontSize={12}
            color={theme.muted}
            textAlign="end"
            iosRenderer="core-text"
            numberOfLines={1}
            layout={{ width: 76 }}
          >
            {window.shortDetail}
          </Text>
        </View>
      ))}
    </View>
  );
}
