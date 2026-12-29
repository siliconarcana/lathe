import {
  findGatewayAccount,
  gatewayCommandFailure,
  type GatewayAccountControl,
  type GatewayConsoleAccount,
} from "@lathe/client-runtime/state/gateway-console";
import { resetCreditSlots } from "@lathe/client-runtime/state/gateway-status";
import { runAtomCommand } from "@lathe/client-runtime/state/runtime";
import { AuthProvidersManageScope } from "@lathe/contracts/auth";
import { TrimmedNonEmptyString } from "@lathe/contracts/baseSchemas";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import { useState } from "react";
import { useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import type { UsageRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment, useEnvironmentScope } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ProviderIcon } from "../modelPicker/ProviderIcon.tsx";
import { SETTINGS_SECTION_GAP, SettingsPage } from "../settings/controls.tsx";
import { ResetCredits } from "../usage/UsageAccountScreen.tsx";
import { GatewayNotice } from "./GatewayNotice.tsx";
import { GatewayAccountLogin } from "./GatewayAccountLogin.tsx";
import { stateToneColor, UsageBar } from "./GatewayWindows.tsx";
import { type Gateway, useGateway, useLiveGateway } from "./useGateway.ts";

const NO_REDEEMS = new Map<string, never>();

function Limits({ account }: { readonly account: GatewayConsoleAccount }) {
  const theme = useTheme();
  if (account.noWindows !== null) {
    return (
      <GroupedSection title="Usage">
        <Text fontSize={16} color={theme.muted} numberOfLines={0} layout={{ padding: 16 }}>
          {account.noWindows}
        </Text>
      </GroupedSection>
    );
  }
  return (
    <GroupedSection title="Usage" separated>
      {account.windows.map((window) => (
        <View key={window.key} layout={{ gap: 8, padding: 16 }}>
          <View layout={{ flexDirection: "row", alignItems: "baseline", gap: 12 }}>
            <Text fontSize={16} color={theme.foreground} numberOfLines={0} layout={{ flex: 1 }}>
              {window.title}
            </Text>
            <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
              {`${window.usedPercent}% used`}
            </Text>
          </View>
          <UsageBar usedPercent={window.usedPercent} tone={window.tone} />
          {window.detail === "" ? null : (
            <Text fontSize={14} color={theme.muted}>
              {account.pooled === null ? window.detail : `Resets in ${window.detail}`}
            </Text>
          )}
        </View>
      ))}
    </GroupedSection>
  );
}

function Controls(props: {
  readonly gateway: Gateway;
  readonly account: GatewayConsoleAccount;
  readonly canManage: boolean;
}) {
  const theme = useTheme();
  const { gateway, account, canManage } = props;
  const [running, setRunning] = useState<GatewayAccountControl["action"] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  if (account.controls.length === 0) return null;
  const run = async (action: GatewayAccountControl["action"]) => {
    setRunning(action);
    setFailure(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.usageLimitSourceAccountControl,
      {
        environmentId: gateway.environmentId,
        input: {
          sourceId: UsageLimitSourceId.make(gateway.view.sourceId),
          account: TrimmedNonEmptyString.make(account.id),
          action,
        },
      },
      { reportFailure: false },
    );
    setRunning(null);
    setFailure(gatewayCommandFailure(result));
  };
  return (
    <GroupedSection
      separated
      problem={failure ?? undefined}
      {...(canManage ? {} : { footer: "This connection cannot manage provider accounts." })}
    >
      {account.controls.map((control) => (
        <View
          key={control.action}
          layout={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 16 }}
        >
          <View layout={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
              {control.title}
            </Text>
            <Text fontSize={13} color={theme.muted} numberOfLines={0}>
              {control.detail}
            </Text>
          </View>
          <View>
            <Button
              label={running === control.action ? "Working…" : control.button}
              disabled={!canManage || !gateway.connected || running !== null}
              onPress={() => void run(control.action)}
            />
          </View>
        </View>
      ))}
    </GroupedSection>
  );
}

function GatewayAccount(props: {
  readonly gateway: Gateway;
  readonly account: GatewayConsoleAccount;
}) {
  const theme = useTheme();
  const { gateway, account } = props;
  const { pooled } = account;
  const canManage = useEnvironmentScope(gateway.environmentId, AuthProvidersManageScope);
  const slots = pooled === null ? [] : resetCreditSlots(pooled, NO_REDEEMS);
  return (
    <View layout={{ gap: SETTINGS_SECTION_GAP }}>
      {!gateway.connected ? (
        <GatewayNotice
          tone="warn"
          message={`Not connected to ${gateway.environmentLabel}. This is the last status it sent.`}
        />
      ) : null}
      <View layout={{ gap: 4, paddingLeft: 8, paddingRight: 8 }}>
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {account.driver === null ? null : <ProviderIcon driver={account.driver} size={18} />}
          <Text
            fontSize={16}
            fontWeight="medium"
            color={theme.foreground}
            iosRenderer="core-text"
            numberOfLines={1}
          >
            {account.name}
          </Text>
          <Text
            fontSize={14}
            color={theme.muted}
            iosRenderer="core-text"
            numberOfLines={1}
            layout={{ flexShrink: 1 }}
          >
            {account.id === account.name ? account.providerLabel : account.id}
          </Text>
        </View>
        <Text
          fontSize={24}
          fontWeight="bold"
          color={
            account.stateTone === "muted"
              ? theme.foreground
              : stateToneColor(theme, account.stateTone)
          }
          numberOfLines={0}
        >
          {account.state}
        </Text>
        <Text fontSize={14} color={theme.muted} numberOfLines={0}>
          {account.stateDetail}
        </Text>
      </View>
      {pooled !== null && (pooled.needsLogin || pooled.login !== null) ? (
        <GatewayAccountLogin
          gateway={gateway}
          account={pooled}
          disabled={!canManage || !gateway.connected}
        />
      ) : null}
      <Limits account={account} />
      <Controls gateway={gateway} account={account} canManage={canManage} />
      {slots.map((slot) => (
        <GroupedSection
          key={slot.kind}
          title={slot.kind === "fable" ? "Fable resets" : "Weekly resets"}
          {...(slot.blocked === null ? {} : { footer: slot.blocked })}
        >
          <View layout={{ padding: 16 }}>
            <ResetCredits
              environmentId={gateway.environmentId}
              input={{
                sourceId: UsageLimitSourceId.make(gateway.view.sourceId),
                accountId: TrimmedNonEmptyString.make(account.id),
                creditId: TrimmedNonEmptyString.make(slot.kind),
              }}
              credits={slot.credits}
              actionLabel={slot.kind === "fable" ? "Use Fable reset" : "Use weekly reset"}
              disabled={!gateway.connected || slot.blocked !== null}
              now={gateway.now}
            />
          </View>
        </GroupedSection>
      ))}
    </View>
  );
}

export function GatewayAccountScreen() {
  const theme = useTheme();
  const { accountId, target } = useRoute().params as UsageRoutes["GatewayAccount"];
  const gateway = useGateway({ target });
  useLiveGateway(gateway);
  const account = findGatewayAccount(gateway?.view ?? null, accountId);
  return (
    <SettingsPage lazy>
      {gateway === null || account === null ? (
        <Text fontSize={16} color={theme.muted} numberOfLines={0}>
          The gateway no longer has this account.
        </Text>
      ) : (
        <GatewayAccount
          key={JSON.stringify([gateway.target, account.id])}
          gateway={gateway}
          account={account}
        />
      )}
    </SettingsPage>
  );
}
