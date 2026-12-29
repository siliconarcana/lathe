import type { StaticScreenProps } from "@react-navigation/native";
import {
  findGatewayAccount,
  gatewayCommandFailure,
  type GatewayAccountControl,
  type GatewayConsoleAccount,
  type GatewayTarget,
} from "@lathe/client-runtime/state/gateway-console";
import { resetCreditSlots } from "@lathe/client-runtime/state/gateway-status";
import { AuthProvidersManageScope } from "@lathe/contracts/auth";
import { TrimmedNonEmptyString } from "@lathe/contracts/baseSchemas";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { Notice } from "../../components/ui/Notice";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { ResetCredits } from "../usage/UsageLimitsSection";
import { GatewayAccountLogin } from "./GatewayAccountLogin";
import { STATE_TONE_CLASS, UsageBar } from "./GatewayWindows";
import { type Gateway, useGateway, useLiveGateway } from "./useGateway";

const NO_REDEEMS = new Map<string, never>();

function Limits({ account }: { readonly account: GatewayConsoleAccount }) {
  if (account.noWindows !== null) {
    return (
      <SettingsSection title="Usage">
        <Text className="p-4 text-base text-foreground-muted">{account.noWindows}</Text>
      </SettingsSection>
    );
  }
  return (
    <SettingsSection title="Usage" separated>
      {account.windows.map((window) => (
        <View key={window.key} accessible className="gap-2 p-4">
          <View className="flex-row items-baseline justify-between gap-3">
            <Text className="shrink text-base text-foreground">{window.title}</Text>
            <Text className="text-base font-lathe-medium tabular-nums text-foreground">
              {window.usedPercent}% used
            </Text>
          </View>
          <UsageBar usedPercent={window.usedPercent} tone={window.tone} />
          {window.detail ? (
            <Text className="text-sm tabular-nums text-foreground-muted">
              {account.pooled ? `Resets in ${window.detail}` : window.detail}
            </Text>
          ) : null}
        </View>
      ))}
    </SettingsSection>
  );
}

function Controls(props: {
  readonly gateway: Gateway;
  readonly account: GatewayConsoleAccount;
  readonly canManage: boolean;
}) {
  const { gateway, account, canManage } = props;
  const send = useAtomCommand(serverEnvironment.usageLimitSourceAccountControl, {
    reportFailure: false,
  });
  const [running, setRunning] = useState<GatewayAccountControl["action"] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  if (account.controls.length === 0) return null;
  const run = async (action: GatewayAccountControl["action"]) => {
    setRunning(action);
    setFailure(null);
    const result = await send({
      environmentId: gateway.environmentId,
      input: {
        sourceId: UsageLimitSourceId.make(gateway.view.sourceId),
        account: TrimmedNonEmptyString.make(account.id),
        action,
      },
    });
    setRunning(null);
    setFailure(gatewayCommandFailure(result));
  };
  return (
    <SettingsSection
      separated
      problem={failure ?? undefined}
      footer={canManage ? undefined : "This connection cannot manage provider accounts."}
    >
      {account.controls.map((control) => (
        <View key={control.action} className="flex-row items-center gap-3 p-4">
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-base text-foreground">{control.title}</Text>
            <Text textRole="footnote" className="text-foreground-muted">
              {control.detail}
            </Text>
          </View>
          <View>
            <Button
              label={control.button}
              accessibilityLabel={`${control.button} ${account.name}`}
              loading={running === control.action}
              disabled={!canManage || !gateway.connected || running !== null}
              onPress={() => void run(control.action)}
            />
          </View>
        </View>
      ))}
    </SettingsSection>
  );
}

export function GatewayAccountScreen({
  route,
}: StaticScreenProps<{ accountId: string; target?: GatewayTarget | undefined }>) {
  const insets = useSafeAreaInsets();
  const gateway = useGateway({ target: route.params.target });
  useLiveGateway(gateway);
  const account = findGatewayAccount(gateway?.view ?? null, route.params.accountId);
  const pooled = account?.pooled ?? null;
  const slots = pooled ? resetCreditSlots(pooled, NO_REDEEMS) : [];
  return (
    <SettingsScreen title={account?.name ?? "Account"}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!gateway || !account ? (
          <Text className="text-base text-foreground-muted">
            The gateway no longer has this account.
          </Text>
        ) : (
          <GatewayAccount
            key={JSON.stringify([gateway.target, account.id])}
            gateway={gateway}
            account={account}
            resets={slots.map((slot) => ({
              kind: slot.kind,
              credits: slot.credits,
              blocked: slot.blocked,
            }))}
          />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function GatewayAccount(props: {
  readonly gateway: Gateway;
  readonly account: GatewayConsoleAccount;
  readonly resets: ReadonlyArray<
    Pick<ReturnType<typeof resetCreditSlots>[number], "kind" | "credits" | "blocked">
  >;
}) {
  const { gateway, account, resets } = props;
  const { pooled } = account;
  const canManage = useEnvironmentScope(gateway.environmentId, AuthProvidersManageScope);
  return (
    <>
      {!gateway.connected ? (
        <Notice
          tone="warning"
          message={`Not connected to ${gateway.environmentLabel}. This is the last status it sent.`}
        />
      ) : null}
      <View className="gap-1 px-2">
        <View className="flex-row items-center gap-2">
          {account.driver ? <ProviderIcon provider={account.driver} size={18} /> : null}
          <Text className="text-sm text-foreground-muted">
            {account.id === account.name
              ? account.providerLabel
              : `${account.providerLabel}, ${account.id}`}
          </Text>
        </View>
        <Text
          accessibilityLiveRegion="polite"
          className={cn(
            "text-2xl font-lathe-bold tabular-nums",
            account.stateTone === "muted" ? "text-foreground" : STATE_TONE_CLASS[account.stateTone],
          )}
        >
          {account.state}
        </Text>
        <Text selectable className="text-sm text-foreground-muted">
          {account.stateDetail}
        </Text>
      </View>
      {pooled && (pooled.needsLogin || pooled.login) ? (
        <GatewayAccountLogin
          gateway={gateway}
          account={pooled}
          disabled={!canManage || !gateway.connected}
        />
      ) : null}
      <Limits account={account} />
      <Controls gateway={gateway} account={account} canManage={canManage} />
      {resets.map((slot) => (
        <SettingsSection
          key={slot.kind}
          title={slot.kind === "fable" ? "Fable resets" : "Weekly resets"}
          footer={slot.blocked ?? undefined}
        >
          <View className="p-4">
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
        </SettingsSection>
      ))}
    </>
  );
}
