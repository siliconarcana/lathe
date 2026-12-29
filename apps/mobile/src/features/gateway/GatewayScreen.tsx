import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import type {
  GatewayConsoleAccount,
  GatewayConsoleView,
  GatewayTarget,
} from "@lathe/client-runtime/state/gateway-console";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { GatewayRelaySection } from "./GatewayRelay";
import { GatewaySignIn, GatewaySignOutRow } from "./GatewaySignIn";
import { CompactWindows, STATE_TONE_CLASS } from "./GatewayWindows";
import { useGateway, useLiveGateway } from "./useGateway";

const RELAY_TONE_CLASS = {
  ok: "text-foreground",
  warn: "text-warning-foreground",
  crit: "text-danger-foreground",
} as const;

function Stat(props: {
  readonly label: string;
  readonly value: string;
  readonly detail?: string | null;
  readonly valueClassName?: string;
}) {
  return (
    <View accessible className="min-w-0 shrink gap-0.5">
      <Text className="text-xs text-foreground-muted">{props.label}</Text>
      <Text
        className={cn(
          "text-lg font-lathe-medium tabular-nums text-foreground",
          props.valueClassName,
        )}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {props.value}
        {props.detail ? (
          <Text className="text-xs font-sans text-foreground-muted"> {props.detail}</Text>
        ) : null}
      </Text>
    </View>
  );
}

function Summary({ view }: { readonly view: GatewayConsoleView }) {
  const { spend, relay } = view;
  return (
    <View className="gap-4">
      <View accessible className="gap-1 px-2">
        <Text className="text-2xl font-lathe-bold tabular-nums text-foreground">{view.runway}</Text>
        {view.runwayDetail ? (
          <Text className="text-sm text-foreground-muted">{view.runwayDetail}</Text>
        ) : null}
      </View>
      <SettingsSection>
        <View className="flex-row justify-between gap-4 p-4">
          <Stat label="In flight" value={String(view.inflight)} />
          {spend ? (
            <Stat
              label="Metered spend"
              value={spend.amount}
              detail={spend.cap ? `of ${spend.cap}` : null}
            />
          ) : null}
          {relay ? (
            <Stat
              label="Relay"
              value={relay.label}
              detail={relay.detail}
              valueClassName={RELAY_TONE_CLASS[relay.tone]}
            />
          ) : null}
        </View>
      </SettingsSection>
    </View>
  );
}

function AccountRow(props: {
  readonly account: GatewayConsoleAccount;
  readonly onPress: () => void;
}) {
  const { account } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        account.name,
        account.state,
        account.pinned ? "Pinned" : null,
        account.noWindows,
        ...account.windows.map((window) => `${window.title} ${window.usedPercent}% used`),
      ]
        .filter(Boolean)
        .join(", ")}
      onPress={props.onPress}
      className="gap-2 px-4 py-3 active:opacity-60"
    >
      <View className="flex-row items-center gap-2">
        <Text className="shrink text-base font-lathe-medium text-foreground" numberOfLines={1}>
          {account.name}
        </Text>
        {account.pinned ? <Text className="text-xs text-foreground-muted">Pinned</Text> : null}
        <Text
          className={cn("min-w-0 flex-1 text-right text-sm", STATE_TONE_CLASS[account.stateTone])}
          numberOfLines={1}
        >
          {account.state}
        </Text>
        <SymbolView
          name="chevron.right"
          size={14}
          tintColorClassName="accent-chevron"
          type="monochrome"
          weight="semibold"
        />
      </View>
      <CompactWindows account={account} />
    </Pressable>
  );
}

export function GatewayScreen({
  route,
}: StaticScreenProps<{ target?: GatewayTarget } | undefined>) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const gateway = useGateway(route.params);
  useLiveGateway(gateway);
  const openAccount = (accountId: string) =>
    navigation.navigate("SettingsGatewayAccount", { accountId, target: gateway?.target });
  const view = gateway?.view;
  return (
    <SettingsScreen title={view?.label ?? "Iris"}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!gateway || !view ? (
          <EmptyState
            variant="plain"
            title="No Iris gateway"
            detail="Add an Iris source in Settings → Providers on web or desktop, then connect to that environment here."
          />
        ) : (
          <>
            {gateway.connected ? null : (
              <Notice
                tone="warning"
                message={`Not connected to ${gateway.environmentLabel}. This is the last status it sent.`}
              />
            )}
            {view.status !== "live" ? (
              <GatewaySignIn gateway={gateway} />
            ) : (
              <>
                {view.notices.map((notice) => {
                  const { account } = notice;
                  return (
                    <View key={notice.key} className="gap-2">
                      <Notice
                        tone={notice.tone === "crit" ? "danger" : "warning"}
                        title={notice.title}
                        message={notice.detail}
                      />
                      {account?.signIn ? (
                        <Button
                          label="Sign in again"
                          tone="primary"
                          onPress={() => openAccount(account.id)}
                        />
                      ) : null}
                    </View>
                  );
                })}
                <Summary view={view} />
                {view.groups.map((group) => (
                  <SettingsSection
                    key={group.key}
                    title={group.label}
                    titleIcon={
                      group.driver ? <ProviderIcon provider={group.driver} size={16} /> : undefined
                    }
                    trailing={
                      <Text textRole="footnote" className="px-2 text-foreground-muted">
                        {group.note}
                      </Text>
                    }
                    separated
                  >
                    {group.accounts.map((account) => (
                      <AccountRow
                        key={account.id}
                        account={account}
                        onPress={() => openAccount(account.id)}
                      />
                    ))}
                  </SettingsSection>
                ))}
                {view.controllable && view.relay ? <GatewayRelaySection gateway={gateway} /> : null}
              </>
            )}
            {view.status === "live" || view.status === "offline" ? (
              <GatewaySignOutRow gateway={gateway} />
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
