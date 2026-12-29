import type { GatewayConsoleAccount } from "@lathe/client-runtime/state/gateway-console";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

export const STATE_TONE_CLASS = {
  live: "text-adaptive-emerald-600-400",
  info: "text-adaptive-sky-600-400",
  warn: "text-warning-foreground",
  crit: "text-danger-foreground",
  muted: "text-foreground-muted",
} as const;

const BAR_TONE_CLASS = {
  ok: "bg-foreground-muted",
  muted: "bg-foreground-muted",
  warn: "bg-amber-500",
  crit: "bg-red-500",
} as const;

type Window = GatewayConsoleAccount["windows"][number];

export function UsageBar(props: Pick<Window, "usedPercent" | "tone">) {
  return (
    <View className="h-1.5 flex-row overflow-hidden rounded-full bg-foreground/10">
      <View
        className={cn("h-full rounded-full", BAR_TONE_CLASS[props.tone])}
        style={{ flex: props.usedPercent }}
      />
      <View style={{ flex: Math.max(0, 100 - props.usedPercent) }} />
    </View>
  );
}

/** One account's limits, a line each, with the figures in columns that align down the list. */
export function CompactWindows(props: { readonly account: GatewayConsoleAccount }) {
  const { windows, noWindows, state } = props.account;
  if (noWindows !== null) {
    return (
      <Text textRole="footnote" className="text-foreground-muted">
        {noWindows}
      </Text>
    );
  }
  return (
    <View className={cn("gap-1.5", state === "Paused" && "opacity-50")}>
      {windows.map((window) => (
        <View key={window.key} className="flex-row items-center gap-2">
          <Text className="w-12 text-xs text-foreground-muted" numberOfLines={1}>
            {window.label}
          </Text>
          <View className="flex-1">
            <UsageBar usedPercent={window.usedPercent} tone={window.tone} />
          </View>
          <Text className="w-10 text-right text-xs font-lathe-medium tabular-nums text-foreground">
            {window.usedPercent}%
          </Text>
          <Text
            className="w-20 text-right text-xs tabular-nums text-foreground-muted"
            numberOfLines={1}
          >
            {window.shortDetail}
          </Text>
        </View>
      ))}
    </View>
  );
}
