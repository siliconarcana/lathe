import {
  type UsageSourceKind,
  usageSourceKindLabel,
  usageSourceName,
} from "@lathe/client-runtime/usage-sources";
import type { UsageLimitSourceSnapshot } from "@lathe/contracts/providerUsageLimits";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { EnvironmentId } from "@lathe/contracts/baseSchemas";
import type { UnifiedSettings } from "@lathe/contracts/settings";
import { UsageLimitSourceId } from "@lathe/contracts/usageLimitSourceId";
import { T, useGT, useMessages, Var } from "gt-react";
import { LinkIcon, NetworkIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useServerConfigs } from "../../state/entities";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { UsageLimitSourceDialog, type UsageSourceTarget } from "./AddUsageLimitSourceDialog";
import {
  RemoveSettingsItemDialog,
  SettingsItemRow,
  useSaveEnvironmentSettings,
} from "./SettingsItemRow";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const KIND_ICONS = { cliproxy: NetworkIcon, http: LinkIcon, iris: NetworkIcon };

/** Rows that list, add, edit, and remove the places one environment reads usage limits from. */
export function UsageProviderSettings({
  environmentId,
  environmentLabel,
  sources,
  readOnly,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly sources: UnifiedSettings["usageLimitSources"];
  readonly readOnly: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const saveSettings = useSaveEnvironmentSettings(environmentId);
  const readings = useServerConfigs().get(environmentId)?.usageLimitSources;
  const [editing, setEditing] = useState<UsageSourceTarget | null>(null);
  const [removing, setRemoving] = useState<{
    readonly id: UsageLimitSourceId;
    readonly name: string;
  } | null>(null);
  const kinds: ReadonlyArray<{ readonly kind: UsageSourceKind; readonly description: string }> = [
    { kind: "cliproxy", description: gt`Limits of every account a hub pools` },
    { kind: "iris", description: gt`Account and pool limits from your gateway` },
    { kind: "http", description: gt`Limits your own endpoint reports as JSON` },
  ];

  return (
    <>
      <SettingsSection
        {...searchableSetting("usage-providers")}
        description={gt`Other places to read subscription limits from. They show in Usage → Limits.`}
        headerAction={
          !readOnly ? (
            <Menu>
              <MenuTrigger render={<Button size="xs" variant="outline" />}>
                <PlusIcon className="size-3" aria-hidden />
                <T>Add source</T>
              </MenuTrigger>
              <MenuPopup align="end">
                {kinds.map(({ kind, description }) => {
                  const Icon = KIND_ICONS[kind];
                  return (
                    <MenuItem key={kind} onClick={() => setEditing({ kind, saved: null })}>
                      <Icon aria-hidden />
                      <span className="grid py-0.5">
                        <span>{usageSourceKindLabel(kind, m)}</span>
                        <span className="text-xs text-muted-foreground">{description}</span>
                      </span>
                    </MenuItem>
                  );
                })}
              </MenuPopup>
            </Menu>
          ) : null
        }
      >
        {Object.keys(sources).length === 0 ? (
          <SettingsRow title={gt`No usage sources yet`} />
        ) : null}
        {Object.entries(sources).map(([key, source]) => {
          const id = UsageLimitSourceId.make(key);
          const name = usageSourceName(source);
          const Icon = KIND_ICONS[source.kind];
          const snapshot = readings?.find((reading) => reading.id === id);
          return (
            <SettingsItemRow
              key={id}
              environmentId={environmentId}
              settingPath={`usageLimitSources.${id}`}
              icon={<Icon aria-hidden />}
              name={name}
              detail={
                <>
                  {usageSourceKindLabel(source.kind, m)} · <bdi dir="ltr">{source.url}</bdi>
                </>
              }
              menuItems={
                source.kind === "iris" ? (
                  <GatewayAuthAction
                    environmentId={environmentId}
                    sourceId={id}
                    snapshot={snapshot}
                  />
                ) : null
              }
              note={source.kind === "iris" ? <GatewayAuthStatus snapshot={snapshot} /> : null}
              problem={source.enabled ? snapshot?.error : undefined}
              enabled={source.enabled}
              readOnly={readOnly}
              onEnabledChange={(enabled) =>
                updateSettings({ usageLimitSources: { [id]: { ...source, enabled } } })
              }
              onEdit={() => setEditing({ kind: source.kind, saved: { id, source } })}
              onRemove={() => setRemoving({ id, name })}
            />
          );
        })}
      </SettingsSection>
      {editing !== null && !readOnly ? (
        <UsageLimitSourceDialog
          target={editing}
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          sources={sources}
          // A save that finishes after another dialog opened leaves that one open.
          onClose={() => setEditing((current) => (current === editing ? null : current))}
        />
      ) : null}
      {removing !== null && !readOnly ? (
        <RemoveSettingsItemDialog
          name={removing.name}
          description={
            <T>
              Its limits no longer show in Usage. Any key stored on <Var>{environmentLabel}</Var> is
              deleted.
            </T>
          }
          onRemove={() => saveSettings({ usageLimitSources: { [removing.id]: null } })}
          onClose={() => setRemoving((current) => (current === removing ? null : current))}
        />
      ) : null}
    </>
  );
}

function GatewayAuthStatus({
  snapshot,
}: {
  readonly snapshot: UsageLimitSourceSnapshot | undefined;
}) {
  const auth = snapshot?.proxy?.auth;
  if (!auth) return null;
  if (auth.state === "signedIn") {
    return (
      <>
        <T>Signed in</T>
      </>
    );
  }
  if (auth.state === "pending") {
    return (
      <>
        <T>
          Confirm device code{" "}
          <code className="font-mono tracking-widest">
            <Var>{auth.userCode}</Var>
          </code>{" "}
          at{" "}
          <a
            className="underline"
            href={auth.verificationUrlComplete ?? auth.verificationUrl}
            target="_blank"
            rel="noreferrer"
          >
            <Var>{auth.verificationUrl}</Var>
          </a>
          , then sign in with your password and a passkey or authenticator code. This row updates
          when you finish.
        </T>
      </>
    );
  }
  return (
    <>
      <T>Not signed in</T>
    </>
  );
}

function GatewayAuthAction({
  environmentId,
  sourceId,
  snapshot,
}: {
  readonly environmentId: EnvironmentId;
  readonly sourceId: UsageLimitSourceId;
  readonly snapshot: UsageLimitSourceSnapshot | undefined;
}) {
  const auth = useAtomCommand(serverEnvironment.usageLimitSourceAuth);
  const state = snapshot?.proxy?.auth.state ?? "signedOut";
  const action = state === "signedIn" ? "signOut" : state === "pending" ? "cancel" : "start";
  return (
    <MenuItem onClick={() => void auth({ environmentId, input: { sourceId, action } })}>
      {state === "signedIn" ? (
        <T>Sign out</T>
      ) : state === "pending" ? (
        <T>Cancel sign-in</T>
      ) : (
        <T>Sign in</T>
      )}
    </MenuItem>
  );
}
