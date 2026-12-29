import { gatewayCommandFailure } from "@lathe/client-runtime/state/gateway-console";
import { AuthProvidersManageScope } from "@lathe/contracts/auth";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import type { Gateway } from "./useGateway";

function useGatewayAuth(gateway: Gateway) {
  const send = useAtomCommand(serverEnvironment.usageLimitSourceAuth, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async (action: "start" | "cancel" | "signOut") => {
    setBusy(true);
    setFailure(null);
    const result = await send({
      environmentId: gateway.environmentId,
      input: { sourceId: UsageLimitSourceId.make(gateway.view.sourceId), action },
    });
    setBusy(false);
    setFailure(gatewayCommandFailure(result));
  };
  return { busy, failure, run };
}

/** Signs the Lathe server in to the gateway as this user, with a code confirmed in a browser. */
export function GatewaySignIn({ gateway }: { readonly gateway: Gateway }) {
  const { pending, status, error } = gateway.view;
  const { busy, failure, run } = useGatewayAuth(gateway);
  const canManage = useEnvironmentScope(gateway.environmentId, AuthProvidersManageScope);
  const disabled = busy || !canManage || !gateway.connected;
  return (
    <SettingsSection
      problem={failure ?? undefined}
      footer={canManage ? undefined : "This connection cannot manage provider accounts."}
    >
      <View className="gap-4 p-4">
        {pending ? (
          <>
            <Text className="text-base text-foreground">
              Open the sign-in page, confirm this code, then sign in. This screen updates on its
              own.
            </Text>
            <Text
              selectable
              className="text-center text-2xl font-lathe-bold tracking-widest text-foreground"
            >
              {pending.userCode}
            </Text>
            <View className="gap-2.5">
              <Button
                label="Copy code and open sign-in page"
                tone="primary"
                fullWidth
                onPress={() => {
                  copyTextWithHaptic(pending.userCode);
                  void tryOpenExternalUrl(pending.verificationUrl, "provider-auth");
                }}
              />
              <Button
                label="Cancel"
                fullWidth
                disabled={disabled}
                onPress={() => void run("cancel")}
              />
            </View>
          </>
        ) : status === "signedOut" ? (
          <>
            <Text className="text-base text-foreground">
              Sign in to see your accounts, how long they will last, and what needs you.
            </Text>
            <Button
              label="Sign in to Iris"
              tone="primary"
              fullWidth
              loading={busy}
              disabled={disabled}
              onPress={() => void run("start")}
            />
          </>
        ) : (
          <Text className="text-base text-foreground">
            {error ?? "The gateway could not be read."}
          </Text>
        )}
      </View>
    </SettingsSection>
  );
}

/** The way back out of `GatewaySignIn`. */
export function GatewaySignOutRow({ gateway }: { readonly gateway: Gateway }) {
  const { busy, failure, run } = useGatewayAuth(gateway);
  const canManage = useEnvironmentScope(gateway.environmentId, AuthProvidersManageScope);
  return (
    <SettingsSection
      problem={failure ?? undefined}
      footer={`Read through ${gateway.environmentLabel}.`}
    >
      <ListActionRow
        label="Sign out of Iris"
        tone="danger"
        loading={busy}
        disabled={!canManage || !gateway.connected}
        onPress={() =>
          Dialog.alert(
            "Sign out of Iris?",
            `${gateway.environmentLabel} stops reading the gateway. Your accounts stay signed in there.`,
            [
              { text: "Cancel", style: "cancel" },
              { text: "Sign out", style: "destructive", onPress: () => void run("signOut") },
            ],
          )
        }
      />
    </SettingsSection>
  );
}
