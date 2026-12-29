import { gatewayCommandFailure } from "@lathe/client-runtime/state/gateway-console";
import { runAtomCommand } from "@lathe/client-runtime/state/runtime";
import { AuthProvidersManageScope } from "@lathe/contracts/auth";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { openUrl } from "../../platform/native.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment, useEnvironmentScope } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirmAction, copyText } from "../../ui/uikit.ts";
import type { Gateway } from "./useGateway.ts";

function useGatewayAuth(gateway: Gateway) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async (action: "start" | "cancel" | "signOut") => {
    setBusy(true);
    setFailure(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.usageLimitSourceAuth,
      {
        environmentId: gateway.environmentId,
        input: { sourceId: UsageLimitSourceId.make(gateway.view.sourceId), action },
      },
      { reportFailure: false },
    );
    setBusy(false);
    setFailure(gatewayCommandFailure(result));
  };
  return { busy, failure, run };
}

/** Signs the Lathe server in to the gateway as this user, with a code confirmed in a browser. */
export function GatewaySignIn({ gateway }: { readonly gateway: Gateway }) {
  const theme = useTheme();
  const { pending, status, error } = gateway.view;
  const { busy, failure, run } = useGatewayAuth(gateway);
  const canManage = useEnvironmentScope(gateway.environmentId, AuthProvidersManageScope);
  const disabled = busy || !canManage || !gateway.connected;
  const text = (value: string) => (
    <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
      {value}
    </Text>
  );
  return (
    <GroupedSection
      problem={failure ?? undefined}
      {...(canManage ? {} : { footer: "This connection cannot manage provider accounts." })}
    >
      <View layout={{ gap: 16, padding: 16 }}>
        {pending ? (
          <>
            {text(
              "Open the sign-in page, confirm this code, then sign in. This screen updates on its own.",
            )}
            <Text fontSize={24} fontWeight="bold" color={theme.foreground} textAlign="center">
              {pending.userCode}
            </Text>
            <Button
              label="Copy code and open sign-in page"
              tone="primary"
              fullWidth
              onPress={() => {
                copyText(pending.userCode);
                openUrl(pending.verificationUrl);
              }}
            />
            <Button
              label="Cancel"
              fullWidth
              disabled={disabled}
              onPress={() => void run("cancel")}
            />
          </>
        ) : status === "signedOut" ? (
          <>
            {text("Sign in to see your accounts, how long they will last, and what needs you.")}
            <Button
              label={busy ? "Starting…" : "Sign in to Iris"}
              tone="primary"
              fullWidth
              disabled={disabled}
              onPress={() => void run("start")}
            />
          </>
        ) : (
          text(error ?? "The gateway could not be read.")
        )}
      </View>
    </GroupedSection>
  );
}

/** The way back out of `GatewaySignIn`. */
export function GatewaySignOutRow({ gateway }: { readonly gateway: Gateway }) {
  const theme = useTheme();
  const { busy, failure, run } = useGatewayAuth(gateway);
  const canManage = useEnvironmentScope(gateway.environmentId, AuthProvidersManageScope);
  const signOut = async () => {
    const confirmed = await confirmAction({
      title: "Sign out of Iris?",
      message: `${gateway.environmentLabel} stops reading the gateway. Your accounts stay signed in there.`,
      actionTitle: "Sign out",
      destructive: true,
    });
    if (confirmed) await run("signOut");
  };
  return (
    <GroupedSection
      problem={failure ?? undefined}
      footer={`Read through ${gateway.environmentLabel}.`}
    >
      <GroupedRow
        title={busy ? "Signing out…" : "Sign out of Iris"}
        tint={theme.danger}
        disabled={busy || !canManage || !gateway.connected}
        onPress={() => void signOut()}
      />
    </GroupedSection>
  );
}
