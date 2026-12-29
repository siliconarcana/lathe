import { gatewayCommandFailure } from "@lathe/client-runtime/state/gateway-console";
import {
  pasteLoginGuide,
  pasteLoginProblem,
  type ProxyAccountView,
} from "@lathe/client-runtime/state/gateway-status";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import type { Gateway } from "./useGateway";

/**
 * Signs one pooled account in again. The gateway runs the provider's sign-in and keeps the
 * credential; this shows what the user must do and follows the login as the server publishes it.
 */
export function GatewayAccountLogin(props: {
  readonly gateway: Gateway;
  readonly account: ProxyAccountView;
  readonly disabled: boolean;
}) {
  const { gateway, account } = props;
  const { login } = account;
  const send = useAtomCommand(serverEnvironment.usageLimitSourceAccountLogin, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const guide = pasteLoginGuide(account.driver);
  const working = busy || login?.step === "working";
  const disabled = props.disabled || working;

  const run = async (
    input: { action: "start" } | { action: "cancel" } | { action: "submit"; code: string },
  ) => {
    setBusy(true);
    setFailure(null);
    const result = await send({
      environmentId: gateway.environmentId,
      input: {
        sourceId: UsageLimitSourceId.make(gateway.view.sourceId),
        account: account.id,
        ...input,
      },
    });
    setBusy(false);
    setFailure(gatewayCommandFailure(result));
    return result._tag === "Success";
  };
  const submit = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed || disabled) return;
    const problem = pasteLoginProblem(guide, trimmed);
    if (problem !== null) {
      setFailure(problem);
      setCode("");
      return;
    }
    if (await run({ action: "submit", code: trimmed })) setCode("");
  };
  const paste = async () => {
    const value = await Clipboard.getStringAsync().catch(() => "");
    setCode(value);
    await submit(value);
  };

  const problem = failure ?? login?.message ?? undefined;
  if (!login || login.step === "failed" || login.step === "done") {
    // A finished login stays published for a moment after the account is back in the pool.
    if (login?.step === "done" && !account.needsLogin) return null;
    return (
      <SettingsSection
        problem={problem}
        footer="The gateway runs the sign-in and keeps the credential. Nothing is stored here."
      >
        <View className="p-4">
          <Button
            label={login?.step === "failed" ? "Start again" : `Sign in to ${account.name}`}
            tone="primary"
            fullWidth
            loading={working}
            disabled={disabled}
            onPress={() => void run({ action: "start" })}
          />
        </View>
      </SettingsSection>
    );
  }

  const cancel = (
    <Button
      label="Cancel"
      fullWidth
      disabled={disabled}
      onPress={() => void run({ action: "cancel" })}
    />
  );
  if (login.step === "approve") {
    const { userCode, verificationUrl } = login;
    return (
      <SettingsSection title="Sign in" problem={problem}>
        <View className="gap-4 p-4">
          <Text className="text-base text-foreground">
            Enter this code at OpenAI, signed in as this account. This screen updates once you
            approve it.
          </Text>
          <Text
            selectable
            className="text-center text-2xl font-lathe-bold tracking-widest text-foreground"
          >
            {userCode}
          </Text>
          <View className="gap-2.5">
            {userCode && verificationUrl ? (
              <Button
                label="Copy code and open OpenAI"
                tone="primary"
                fullWidth
                onPress={() => {
                  copyTextWithHaptic(userCode);
                  void tryOpenExternalUrl(verificationUrl, "provider-auth");
                }}
              />
            ) : null}
            {cancel}
          </View>
        </View>
      </SettingsSection>
    );
  }

  const { authorizeUrl } = login;
  return (
    <SettingsSection title="Sign in" problem={problem}>
      <View className="gap-3 p-4">
        {guide.steps.map((step, index) => (
          <View key={step} className="flex-row gap-3">
            <Text className="w-5 text-base tabular-nums text-foreground-muted">{index + 1}.</Text>
            <Text className="min-w-0 flex-1 text-base text-foreground">{step}</Text>
          </View>
        ))}
        {authorizeUrl ? (
          <Button
            label="Open consent page"
            tone="primary"
            fullWidth
            disabled={disabled}
            onPress={() => void tryOpenExternalUrl(authorizeUrl, "provider-auth")}
          />
        ) : null}
      </View>
      <ListInputRow
        label="Code"
        value={code}
        onChangeText={setCode}
        placeholder={guide.placeholder}
        disabled={disabled}
        keyboard="verbatim"
        returnKeyType="done"
        onSubmit={(value) => void submit(value)}
      />
      <View className="gap-2.5 p-4">
        {code.trim() ? (
          <Button
            label="Submit code"
            tone="primary"
            fullWidth
            loading={working}
            disabled={disabled}
            onPress={() => void submit(code)}
          />
        ) : (
          <Button
            label="Paste code"
            fullWidth
            loading={working}
            disabled={disabled}
            onPress={() => void paste()}
          />
        )}
        {cancel}
      </View>
    </SettingsSection>
  );
}
