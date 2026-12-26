import { useAtomValue } from "@effect/atom-react";
import { themeSync } from "../../../state/themeSync";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText, AppTextInput } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { FitSheet } from "../../../components/ui/FitSheet";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { ThemeColorWell } from "../../../components/ui/ThemeColorWell";
import {
  customThemeColors,
  emptyCustomThemes,
  isPalette,
  removeCustomTheme,
  saveCustomTheme,
  type CustomTheme,
  type CustomPalette,
} from "../../../lib/customThemes";
import { type MobileThemeAppearance, type MobileThemeVariables } from "../../../lib/mobileTheme";
import { uuidv4 } from "../../../lib/uuid";
import { saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useAppearancePreferences } from "./AppearancePreferencesProvider";

function seed(variables: MobileThemeVariables): CustomPalette {
  return { canvas: variables["--color-screen"], accent: variables["--color-primary"] };
}

function ColorRow(props: {
  readonly label: string;
  readonly value: string;
  readonly color: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <View className="flex-row items-center gap-2 px-3 py-1">
      <ThemeColorWell label={props.label} value={props.color} onChange={props.onChange} />
      <AppText className="flex-1 text-base">{props.label}</AppText>
      <AppTextInput
        accessibilityLabel={props.label}
        className="min-h-11 min-w-28 rounded-xl border-0 bg-subtle px-3 py-2 text-center font-mono text-base"
        autoCapitalize="characters"
        selectTextOnFocus
        autoCorrect={false}
        maxLength={7}
        returnKeyType="done"
        value={props.value.toUpperCase()}
        onChangeText={(text) =>
          props.onChange(text.length === 6 && !text.startsWith("#") ? "#" + text : text)
        }
      />
    </View>
  );
}

function ThemePreview({ colors }: { colors: ReturnType<typeof customThemeColors> }) {
  const gt = useGT();
  const command = "go test ./...";
  return (
    <View
      className="gap-3 rounded-3xl border border-border p-4"
      style={{ backgroundColor: colors.canvas }}
    >
      <View
        className="self-end rounded-2xl px-4 py-2"
        style={{ backgroundColor: colors.messageSurface }}
      >
        <AppText style={{ color: colors.messageForeground }}>{gt`Run the tests`}</AppText>
      </View>
      <View className="gap-2">
        <AppText className="font-lathe-medium" style={{ color: colors.text }}>
          Lathe
        </AppText>
        <View className="rounded-xl px-3 py-2" style={{ backgroundColor: colors.codeBackground }}>
          <AppText className="font-mono text-sm" style={{ color: colors.codeForeground }}>
            {command}
          </AppText>
        </View>
        <AppText style={{ color: colors.text }}>{gt`All tests passed`}</AppText>
      </View>
      <View
        className="flex-row items-center gap-3 rounded-full border p-1.5 pl-4"
        style={{ backgroundColor: colors.surfaceRaised, borderColor: colors.input }}
      >
        <AppText
          className="flex-1 text-sm"
          style={{ color: colors.placeholder }}
        >{gt`Message`}</AppText>
        <View
          className="size-8 items-center justify-center rounded-full"
          style={{ backgroundColor: colors.messageAction }}
        >
          <SymbolView name="arrow.up" size={18} tintColor={colors.messageActionForeground} />
        </View>
      </View>
    </View>
  );
}

export function ThemeEditorSheet({
  route,
}: StaticScreenProps<{ readonly theme: CustomTheme | null }>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { themeAppearance, themeVariablesByAppearance, customThemes } = useAppearancePreferences();
  const initial = route.params.theme;
  const { selected } = useAtomValue(themeSync.picker);
  const [mode, setMode] = useState<MobileThemeAppearance>(() => {
    if (initial && customThemes.light !== customThemes.dark) {
      if (customThemes.light === initial.id) return "light";
      if (customThemes.dark === initial.id) return "dark";
    }
    return themeAppearance;
  });
  const [draft, setDraft] = useState<CustomTheme>(
    () =>
      initial ?? {
        id: uuidv4(),
        name: "",
        light: seed(themeVariablesByAppearance.light),
        dark: seed(themeVariablesByAppearance.dark),
      },
  );
  const [saving, setSaving] = useState(false);
  const save = useAtomCommand(saveMobilePreferences);
  const name = draft.name.trim();
  const duplicate = customThemes.items.some(
    (item) => item.id !== draft.id && item.name.toLowerCase() === name.toLowerCase(),
  );
  const palette = draft[mode];
  const valid = isPalette(palette);
  const colors = customThemeColors(mode, valid ? palette : seed(themeVariablesByAppearance[mode]));
  const canSave = isPalette(draft.light) && isPalette(draft.dark) && name.length > 0 && !duplicate;
  const update = (next: CustomPalette) => setDraft({ ...draft, [mode]: next });
  const persist = async (remove: boolean) => {
    if (saving || (!remove && !canSave)) return;
    setSaving(true);
    const result = await save({
      transform: (current) => {
        const library = current.customThemes ?? emptyCustomThemes;
        return {
          customThemes: remove
            ? removeCustomTheme(library, draft.id)
            : saveCustomTheme(library, { ...draft, name }, mode),
        };
      },
    });
    if (AsyncResult.isSuccess(result)) navigation.goBack();
    else {
      setSaving(false);
      Dialog.alert(gt`Could not save settings`);
    }
  };

  return (
    <FitSheet
      avoidsKeyboard
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      header={
        <SheetHeader
          title={initial ? gt`Edit theme` : gt`New theme`}
          onCancel={() => navigation.goBack()}
          dismissDisabled={saving}
          confirm={{
            label: gt`Save`,
            loading: saving,
            disabled: saving || !canSave,
            onPress: () => void persist(false),
          }}
        />
      }
    >
      <AppTextInput
        accessibilityLabel={gt`Theme name`}
        placeholder={gt`Theme name`}
        maxLength={48}
        value={draft.name}
        returnKeyType="done"
        onChangeText={(value) => setDraft({ ...draft, name: value })}
      />
      {duplicate ? (
        <AppText className="text-danger-foreground">{gt`Choose a different name.`}</AppText>
      ) : null}
      <SegmentedControl
        options={[
          { value: "light", label: gt`Light` },
          { value: "dark", label: gt`Dark` },
        ]}
        selected={mode}
        onSelect={(next) => {
          if (valid) setMode(next);
        }}
      />
      <ThemePreview colors={colors} />
      <View key={mode} className="gap-px overflow-hidden rounded-2xl bg-grouped-card">
        <ColorRow
          label={gt`Background`}
          color={colors.canvas}
          value={palette.canvas}
          onChange={(canvas) => update({ ...palette, canvas })}
        />
        <ColorRow
          label={gt`Accent`}
          color={colors.accent}
          value={palette.accent}
          onChange={(accent) => update({ ...palette, accent })}
        />
        <ColorRow
          label={gt`Message bubble`}
          color={colors.messageSurface}
          value={palette.messageSurface ?? colors.messageSurface}
          onChange={(messageSurface) => update({ ...palette, messageSurface })}
        />
      </View>
      <AppText className="px-2 text-sm text-foreground-muted">
        {!valid
          ? gt`Enter six hexadecimal digits for each color.`
          : mode === "dark"
            ? gt`Save to use this theme in dark mode.`
            : gt`Save to use this theme in light mode.`}
      </AppText>
      <Button
        fullWidth
        tone="text"
        label={gt`Reset colors`}
        onPress={() => update(initial?.[mode] ?? seed(themeVariablesByAppearance[mode]))}
      />
      {initial ? (
        <Button
          fullWidth
          tone="danger"
          disabled={saving}
          label={gt`Delete theme`}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Delete theme?`,
              message: selected
                ? initial.name + "\n\n" + gt`This also removes the theme from the shared library.`
                : initial.name,
              confirmText: gt`Delete`,
              destructive: true,
              onConfirm: () => void persist(true),
            })
          }
        />
      ) : null}
    </FitSheet>
  );
}
