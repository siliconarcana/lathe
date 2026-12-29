import { gatewayCommandFailure } from "@lathe/client-runtime/state/gateway-console";
import {
  pasteLoginGuide,
  pasteLoginProblem,
  type ProxyAccountView,
} from "@lathe/client-runtime/state/gateway-status";
import { runAtomCommand } from "@lathe/client-runtime/state/runtime";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { lathePlatform, openUrl } from "../../platform/native.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { useTheme } from "../../ui/theme.ts";
import { copyText } from "../../ui/uikit.ts";
import { FieldRow } from "../settings/controls.tsx";
import type { Gateway } from "./useGateway.ts";

/**
 * Signs one pooled account in again. The gateway runs the provider's sign-in and keeps the
 * credential; this shows what the user must do and follows the login as the server publishes it.
 */
export function GatewayAccountLogin(props: {
  readonly gateway: Gateway;
  readonly account: ProxyAccountView;
  readonly disabled: boolean;
}) {
  const theme = useTheme();
  const { gateway, account } = props;
  const { login } = account;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [code, setCode] = useState("");
  // The field is uncontrolled, so clearing it takes a new one.
  const [field, setField] = useState(0);
  const guide = pasteLoginGuide(account.driver);
  const working = busy || login?.step === "working";
  const disabled = props.disabled || working;

  const run = async (
    input: { action: "start" } | { action: "cancel" } | { action: "submit"; code: string },
  ) => {
    setBusy(true);
    setFailure(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.usageLimitSourceAccountLogin,
      {
        environmentId: gateway.environmentId,
        input: {
          sourceId: UsageLimitSourceId.make(gateway.view.sourceId),
          account: account.id,
          ...input,
        },
      },
      { reportFailure: false },
    );
    setBusy(false);
    setFailure(gatewayCommandFailure(result));
    return result._tag === "Success";
  };
  const replaceCode = (value: string) => {
    setCode(value);
    setField((current) => current + 1);
  };
  const submit = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed || disabled) return;
    const problem = pasteLoginProblem(guide, trimmed);
    if (problem !== null) {
      setFailure(problem);
      replaceCode("");
      return;
    }
    if (await run({ action: "submit", code: trimmed })) replaceCode("");
  };
  const paste = async () => {
    const value = (await lathePlatform().pastedText()) ?? "";
    replaceCode(value);
    await submit(value);
  };

  const problem = failure ?? login?.message ?? undefined;
  if (!login || login.step === "failed" || login.step === "done") {
    // A finished login stays published for a moment after the account is back in the pool.
    if (login?.step === "done" && !account.needsLogin) return null;
    return (
      <GroupedSection
        problem={problem}
        footer="The gateway runs the sign-in and keeps the credential. Nothing is stored here."
      >
        <View layout={{ padding: 16 }}>
          <Button
            label={
              working
                ? "Starting…"
                : login?.step === "failed"
                  ? "Start again"
                  : `Sign in to ${account.name}`
            }
            tone="primary"
            fullWidth
            disabled={disabled}
            onPress={() => void run({ action: "start" })}
          />
        </View>
      </GroupedSection>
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
      <GroupedSection title="Sign in" problem={problem}>
        <View layout={{ gap: 16, padding: 16 }}>
          <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
            Enter this code at OpenAI, signed in as this account. This screen updates once you
            approve it.
          </Text>
          <Text fontSize={24} fontWeight="bold" color={theme.foreground} textAlign="center">
            {userCode ?? ""}
          </Text>
          {userCode && verificationUrl ? (
            <Button
              label="Copy code and open OpenAI"
              tone="primary"
              fullWidth
              onPress={() => {
                copyText(userCode);
                openUrl(verificationUrl);
              }}
            />
          ) : null}
          {cancel}
        </View>
      </GroupedSection>
    );
  }

  const { authorizeUrl } = login;
  return (
    <GroupedSection title="Sign in" problem={problem}>
      <View layout={{ gap: 12, padding: 16 }}>
        {guide.steps.map((step, index) => (
          <View key={step} layout={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
            <Text fontSize={16} color={theme.muted} layout={{ width: 20 }}>
              {`${index + 1}.`}
            </Text>
            <Text
              fontSize={16}
              color={theme.foreground}
              numberOfLines={0}
              layout={{ flex: 1, minWidth: 0 }}
            >
              {step}
            </Text>
          </View>
        ))}
        {authorizeUrl ? (
          <Button
            label="Open consent page"
            tone="primary"
            fullWidth
            disabled={disabled}
            onPress={() => openUrl(authorizeUrl)}
          />
        ) : null}
      </View>
      <FieldRow
        key={field}
        label="Code"
        placeholder={guide.placeholder}
        defaultValue={code}
        disabled={disabled}
        verbatim
        onChange={setCode}
      />
      <View layout={{ gap: 10, padding: 16 }}>
        {code.trim() ? (
          <Button
            label={working ? "Signing in…" : "Submit code"}
            tone="primary"
            fullWidth
            disabled={disabled}
            onPress={() => void submit(code)}
          />
        ) : (
          <Button
            label={working ? "Signing in…" : "Paste code"}
            fullWidth
            disabled={disabled}
            onPress={() => void paste()}
          />
        )}
        {cancel}
      </View>
    </GroupedSection>
  );
}
