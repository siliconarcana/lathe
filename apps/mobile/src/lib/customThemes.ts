import { createVividThemeColors, updateThemeColorFamily } from "@lathe/shared/themeColors";
import type { ThemeAppearance } from "@lathe/shared/themePalettes";
import { SharedTheme, SharedThemePalette } from "@lathe/contracts/settings";
import * as Schema from "effect/Schema";
import { nativeColors, themeColorWithContrast } from "./mobileTheme";

const isCustomTheme = Schema.is(SharedTheme);
const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
export const isPalette = Schema.is(SharedThemePalette);
export type CustomTheme = SharedTheme;
export type CustomPalette = SharedThemePalette;

export interface CustomThemes {
  readonly items: readonly CustomTheme[];
  readonly light: string | null;
  readonly dark: string | null;
}

export const emptyCustomThemes: CustomThemes = { items: [], light: null, dark: null };

export function readCustomThemes(stored: unknown): CustomThemes {
  if (!isRecord(stored) || !Array.isArray(stored.items)) {
    return emptyCustomThemes;
  }
  const items = stored.items.filter(isCustomTheme);
  return replaceCustomThemeItems(stored, items);
}

export function replaceCustomThemeItems(
  stored: { readonly light?: unknown; readonly dark?: unknown },
  items: readonly CustomTheme[],
): CustomThemes {
  const selected = (id: unknown) => items.find((item) => item.id === id)?.id ?? null;
  return { items, light: selected(stored.light), dark: selected(stored.dark) };
}

export function saveCustomTheme(
  library: CustomThemes,
  theme: CustomTheme,
  mode: ThemeAppearance,
): CustomThemes {
  const items = library.items.some((item) => item.id === theme.id)
    ? library.items.map((item) => (item.id === theme.id ? theme : item))
    : [...library.items, theme];
  return { ...library, items, [mode]: theme.id };
}

export function removeCustomTheme(library: CustomThemes, id: string): CustomThemes {
  return {
    items: library.items.filter((item) => item.id !== id),
    light: library.light === id ? null : library.light,
    dark: library.dark === id ? null : library.dark,
  };
}

export function customThemeColors(mode: ThemeAppearance, palette: CustomPalette) {
  const colors = createVividThemeColors(mode, palette.canvas, palette.accent);
  const actions = updateThemeColorFamily(mode, colors, "messageAction", palette.accent);
  const native = nativeColors(
    palette.messageSurface
      ? updateThemeColorFamily(mode, actions, "messageSurface", palette.messageSurface)
      : actions,
  );
  // A generated panel can cross the light/dark boundary on a midtone canvas.
  const panel = (color: string) => themeColorWithContrast(color, native.text);
  return {
    ...native,
    surface: panel(native.surface),
    surfaceRaised: panel(native.surfaceRaised),
    surfaceOverlay: panel(native.surfaceOverlay),
    muted: panel(native.muted),
    secondary: panel(native.secondary),
    sidebar: panel(native.sidebar),
    sidebarRowHover: panel(native.sidebarRowHover),
    sidebarForeground: native.text,
    codeForeground: themeColorWithContrast(native.codeForeground, native.codeBackground),
    messageForeground: themeColorWithContrast(native.messageForeground, native.messageSurface),
  };
}
