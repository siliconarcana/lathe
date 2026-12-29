import type {
  GatewayConsoleAccount,
  GatewayConsoleView,
} from "@lathe/client-runtime/state/gateway-console";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { type ColorValue, Text, View } from "nitro-ui-renderer";

import type { UsageRoutes } from "../../routes.ts";
import { Icon } from "../../ui/Icon.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ProviderIcon } from "../modelPicker/ProviderIcon.tsx";
import { SettingsPage } from "../settings/controls.tsx";
import { GatewayNotice } from "./GatewayNotice.tsx";
import { GatewayRelaySection } from "./GatewayRelay.tsx";
import { GatewaySignIn, GatewaySignOutRow } from "./GatewaySignIn.tsx";
import { CompactWindows, stateToneColor } from "./GatewayWindows.tsx";
import { useGateway, useLiveGateway } from "./useGateway.ts";

function Stat(props: {
  readonly label: string;
  readonly value: string;
  readonly detail?: string | null;
  readonly color?: ColorValue;
}) {
  const theme = useTheme();
  return (
    <View layout={{ gap: 2, flexShrink: 1 }}>
      <Text fontSize={12} color={theme.muted}>
        {props.label}
      </Text>
      <View layout={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
        <Text
          fontSize={18}
          fontWeight="medium"
          color={props.color ?? theme.foreground}
          iosRenderer="core-text"
          numberOfLines={1}
        >
          {props.value}
        </Text>
        {props.detail ? (
          <Text fontSize={12} color={theme.secondary} iosRenderer="core-text" numberOfLines={1}>
            {props.detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function Summary({ view }: { readonly view: GatewayConsoleView }) {
  const theme = useTheme();
  const { spend, relay } = view;
  return (
    <View layout={{ gap: 16 }}>
      <View layout={{ gap: 4, paddingLeft: 8, paddingRight: 8 }}>
        <Text fontSize={24} fontWeight="bold" color={theme.foreground} numberOfLines={0}>
          {view.runway}
        </Text>
        {view.runwayDetail === null ? null : (
          <Text fontSize={14} color={theme.muted} numberOfLines={0}>
            {view.runwayDetail}
          </Text>
        )}
      </View>
      <GroupedSection>
        <View
          layout={{ flexDirection: "row", justifyContent: "space-between", gap: 16, padding: 16 }}
        >
          <Stat label="In flight" value={String(view.inflight)} />
          {spend === null ? null : (
            <Stat
              label="Metered spend"
              value={spend.amount}
              detail={spend.cap === null ? null : `of ${spend.cap}`}
            />
          )}
          {relay === null ? null : (
            <Stat
              label="Relay"
              value={relay.label}
              detail={relay.detail}
              color={
                relay.tone === "ok"
                  ? theme.foreground
                  : relay.tone === "warn"
                    ? theme.warningForeground
                    : theme.danger
              }
            />
          )}
        </View>
      </GroupedSection>
    </View>
  );
}

function GroupHeader(props: {
  readonly driver: string | null;
  readonly label: string;
  readonly note: string;
}) {
  const theme = useTheme();
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 8,
        paddingRight: 8,
      }}
    >
      {props.driver === null ? null : <ProviderIcon driver={props.driver} size={16} />}
      <Text fontSize={13} fontWeight="medium" color={theme.muted} layout={{ flex: 1 }}>
        {props.label}
      </Text>
      <Text fontSize={13} color={theme.muted}>
        {props.note}
      </Text>
    </View>
  );
}

function AccountRow(props: {
  readonly account: GatewayConsoleAccount;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const { account } = props;
  return (
    <Pressable
      onPress={props.onPress}
      layout={{ gap: 8, paddingLeft: 16, paddingRight: 16, paddingTop: 12, paddingBottom: 12 }}
    >
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text
          fontSize={16}
          fontWeight="medium"
          color={theme.foreground}
          iosRenderer="core-text"
          numberOfLines={1}
          layout={{ flexShrink: 1 }}
        >
          {account.name}
        </Text>
        {account.pinned ? (
          <Text fontSize={12} color={theme.muted}>
            Pinned
          </Text>
        ) : null}
        <Text
          fontSize={14}
          color={stateToneColor(theme, account.stateTone)}
          textAlign="end"
          iosRenderer="core-text"
          numberOfLines={1}
          layout={{ flex: 1, minWidth: 0 }}
        >
          {account.state}
        </Text>
        <Icon name="chevron.right" size={14} color={theme.chevron} />
      </View>
      <CompactWindows account={account} />
    </Pressable>
  );
}

export function GatewayScreen() {
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<UsageRoutes>>();
  const params = useRoute().params as UsageRoutes["Gateway"];
  const gateway = useGateway(params);
  useLiveGateway(gateway);
  if (gateway === null) {
    return (
      <SettingsPage lazy>
        <View layout={{ gap: 8, paddingTop: 32, paddingLeft: 24, paddingRight: 24 }}>
          <Text
            fontSize={20}
            fontWeight="bold"
            color={theme.foreground}
            textAlign="center"
            numberOfLines={0}
          >
            No Iris gateway
          </Text>
          <Text fontSize={16} color={theme.muted} textAlign="center" numberOfLines={0}>
            Add an Iris source in Settings → Providers on web or desktop, then connect to that
            environment here.
          </Text>
        </View>
      </SettingsPage>
    );
  }
  const { view, target } = gateway;
  const openAccount = (accountId: string) =>
    navigation.push("GatewayAccount", { accountId, target });
  return (
    // A page too short to scroll starts under the navigation bar unless a List lays it out.
    <SettingsPage lazy={view.status !== "live"}>
      {gateway.connected ? null : (
        <GatewayNotice
          tone="warn"
          message={`Not connected to ${gateway.environmentLabel}. This is the last status it sent.`}
        />
      )}
      {view.status === "live" ? null : <GatewaySignIn gateway={gateway} />}
      {view.notices.map((notice) => {
        const { account } = notice;
        return (
          <GatewayNotice
            key={notice.key}
            tone={notice.tone}
            title={notice.title}
            message={notice.detail}
            action={
              account?.signIn
                ? { label: "Sign in again", onPress: () => openAccount(account.id) }
                : undefined
            }
          />
        );
      })}
      {view.status === "live" ? <Summary view={view} /> : null}
      {view.groups.map((group) => (
        <View key={group.key} layout={{ gap: 8 }}>
          <GroupHeader driver={group.driver} label={group.label} note={group.note} />
          <GroupedSection separated>
            {group.accounts.map((account) => (
              <AccountRow
                key={account.id}
                account={account}
                onPress={() => openAccount(account.id)}
              />
            ))}
          </GroupedSection>
        </View>
      ))}
      {view.status === "live" && view.controllable && view.relay ? (
        <GatewayRelaySection gateway={gateway} />
      ) : null}
      {view.status === "live" || view.status === "offline" ? (
        <GatewaySignOutRow gateway={gateway} />
      ) : null}
    </SettingsPage>
  );
}
