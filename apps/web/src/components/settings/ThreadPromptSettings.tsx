import { ASK_TO_SETTLE_PROMPT } from "@lathe/client-runtime/ask-to-settle";
import { useGT } from "gt-react";
import { useRef } from "react";

import { Textarea } from "../ui/textarea";
import { SettingsRow, SettingResetButton } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

function ThreadPromptSetting(props: {
  readonly settingKey: "threadTitleInstructions" | "settlePrompt";
  readonly searchId: "thread-title-instructions" | "settle-prompt";
  readonly label: string;
  readonly description: string;
  readonly resetLabel: string;
  readonly placeholder: string;
}) {
  const { settingKey } = props;
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const saved = useScopedSettings()[settingKey];
  const { targets } = useSettingsScope();
  const scopeKey = targets.map((target) => `${target.environmentId}:${target.projectId}`).join(",");
  const edited = useRef(false);
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed([settingKey]);

  return (
    <SettingsRow
      serverScoped
      settingKeys={[settingKey]}
      {...searchableSetting(props.searchId)}
      description={props.description}
      resetAction={
        mixed || saved !== "" ? (
          <SettingResetButton
            ariaLabel={props.resetLabel}
            onClick={() => updateSettings({ [settingKey]: "" })}
          />
        ) : null
      }
    >
      <div className="mt-3 max-w-2xl pb-3.5">
        <Textarea
          key={`${scopeKey}:${mixed}:${saved}`}
          aria-label={props.label}
          onChange={() => {
            edited.current = true;
          }}
          rows={4}
          defaultValue={mixed ? "" : saved}
          placeholder={
            mixed
              ? gt`Mixed. Enter instructions to apply to all selected targets.`
              : props.placeholder
          }
          onBlur={(event) => {
            const value = event.target.value.trim();
            if (edited.current && (mixed || value !== saved))
              updateSettings({ [settingKey]: value });
            edited.current = false;
          }}
        />
      </div>
    </SettingsRow>
  );
}

export function ThreadTitleInstructionsSettings() {
  const gt = useGT();
  return (
    <ThreadPromptSetting
      settingKey="threadTitleInstructions"
      searchId="thread-title-instructions"
      label={gt`Thread title instructions`}
      description={gt`Appended to the prompt for new and regenerated thread titles.`}
      resetLabel={gt`Reset thread title instructions to default`}
      placeholder={gt`Keep titles to a few words. Lead with the main subject.`}
    />
  );
}

export function SettlePromptSettings() {
  const gt = useGT();
  return (
    <ThreadPromptSetting
      settingKey="settlePrompt"
      searchId="settle-prompt"
      label={gt`Settle if ready prompt`}
      description={gt`The message Settle if ready sends. If the thread's agent has a skill named settle, that skill runs instead and this prompt is not used.`}
      resetLabel={gt`Reset settle if ready prompt to default`}
      placeholder={ASK_TO_SETTLE_PROMPT}
    />
  );
}
