import { getMobileTerminalTheme } from "../features/terminal/terminalTheme";
import {
  customThemeColors,
  replaceCustomThemeItems,
  emptyCustomThemes,
  readCustomThemes,
  removeCustomTheme,
  saveCustomTheme,
} from "./customThemes";
import { describe, expect, it } from "vite-plus/test";
import {
  BUILT_IN_THEMES,
  T3_CHAT_THEME,
  LATHE_LIGHT_THEME_COLORS,
  LATHE_DARK_THEME_COLORS,
  MOBILE_THEME_IDS,
  getThemeColorsForAppearance,
} from "@lathe/shared/themePalettes";
import {
  readDefaultMobileThemeVariables,
  readGeneratedMobileThemeVariables,
} from "./mobileTheme.test-support";
import * as ios from "./mobileTheme.ios";
import { getMobileThemeRuntimeVariables } from "./mobileThemeVariables";

import {
  createMobileThemeVariables,
  DEFAULT_MOBILE_THEME_ID,
  flattenThemeColor,
  getMobileThemeVariables,
  resolveMobileThemeIds,
  themeColorWithAlpha,
  themeColorToNativeColor,
} from "./mobileTheme";

function relativeLuminance(hex: string): number {
  const channels = hex
    .slice(1)
    .match(/.{2}/g)!
    .map((channel) => Number.parseInt(channel, 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(first: string, second: string): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  return (
    (Math.max(firstLuminance, secondLuminance) + 0.05) /
    (Math.min(firstLuminance, secondLuminance) + 0.05)
  );
}

describe("mobile themes", () => {
  it("declares every runtime theme variable in the static stylesheet", () => {
    const generatedVariables = createMobileThemeVariables(T3_CHAT_THEME.colors, "light");
    expect(Object.keys(readDefaultMobileThemeVariables("light")).sort()).toEqual(
      Object.keys(generatedVariables).sort(),
    );
    expect(Object.keys(readDefaultMobileThemeVariables("dark")).sort()).toEqual(
      Object.keys(generatedVariables).sort(),
    );
  });

  it.each(MOBILE_THEME_IDS)("uses the web color roles for %s in both appearances", (themeId) => {
    for (const appearance of ["light", "dark"] as const) {
      const theme = BUILT_IN_THEMES.find((candidate) => candidate.id === themeId);
      const colors = theme
        ? getThemeColorsForAppearance(theme, appearance)!
        : appearance === "dark"
          ? LATHE_DARK_THEME_COLORS
          : LATHE_LIGHT_THEME_COLORS;
      const variables =
        themeId === DEFAULT_MOBILE_THEME_ID
          ? readDefaultMobileThemeVariables(appearance)
          : getMobileThemeVariables(themeId, appearance);
      expect(variables["--color-screen"]).toBe(themeColorToNativeColor(colors.canvas));
      expect(variables["--color-thread-canvas"]).toBe(variables["--color-screen"]);
      expect(variables["--color-drawer"]).toBe(themeColorToNativeColor(colors.sidebar));
      expect(variables["--color-thread-hover"]).toBe(
        themeColorToNativeColor(colors.sidebarRowHover),
      );
      expect(variables["--color-card"]).toBe(themeColorToNativeColor(colors.surface));
      expect(variables["--color-composer-surface"]).toBe(
        themeColorWithAlpha(variables["--color-grouped-card"], appearance === "dark" ? 0.9 : 0.94),
      );
      expect(variables["--color-thread-selected"]).toBe(
        themeColorToNativeColor(colors.sidebarRowActive),
      );
      expect(variables["--color-thread-selected-foreground"]).toBe(
        themeColorToNativeColor(colors.sidebarForeground),
      );
      expect(variables["--color-primary"]).toBe(themeColorToNativeColor(colors.messageAction));
      if (themeId !== DEFAULT_MOBILE_THEME_ID) {
        expect(variables["--color-user-bubble"]).toBe(
          themeColorToNativeColor(colors.messageSurface),
        );
      }
      expect(
        contrastRatio(variables["--color-foreground"], variables["--color-screen"]),
      ).toBeGreaterThanOrEqual(4.5);
      for (const [foreground, surface] of [
        ["--color-drawer-foreground", "--color-drawer"],
        ["--color-drawer-foreground-muted", "--color-drawer"],
        ["--color-drawer-foreground", "--color-thread-hover"],
        ["--color-drawer-foreground-muted", "--color-thread-hover"],
        ["--color-thread-selected-foreground-muted", "--color-thread-selected"],
        ["--color-primary-foreground", "--color-primary"],
        ["--color-primary-text", "--color-screen"],
        ["--color-primary-text", "--color-card"],
        ["--color-primary-text", "--color-card-alt"],
        ["--color-primary-text", "--color-sheet-solid"],
        ["--color-foreground", "--color-sheet-solid"],
        ["--color-foreground-muted", "--color-sheet-solid"],
        ["--color-primary-text", "--color-grouped-card"],
        ["--color-foreground", "--color-grouped-card"],
        ["--color-foreground-muted", "--color-grouped-card"],
        ["--color-placeholder", "--color-grouped-card"],
        ["--color-secondary-foreground", "--color-secondary"],
        ["--color-user-bubble-foreground", "--color-user-bubble"],
        ["--color-warning-foreground", "--color-warning"],
        ["--color-danger-foreground", "--color-danger"],
        ["--color-md-body", "--color-screen"],
        ["--color-md-strong", "--color-screen"],
        ["--color-md-link", "--color-screen"],
        ["--color-md-code-text", "--color-md-code-bg"],
      ] as const) {
        expect(
          contrastRatio(variables[foreground], variables[surface]),
          `${appearance}: ${foreground} on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrastRatio(
          variables["--color-thread-selected-foreground"],
          variables["--color-thread-selected"],
        ),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(MOBILE_THEME_IDS)("separates %s filled groups from their sheets", (themeId) => {
    for (const appearance of ["light", "dark"] as const) {
      const generated = readGeneratedMobileThemeVariables(
        themeId === DEFAULT_MOBILE_THEME_ID ? appearance : `${themeId}-${appearance}`,
      );
      expect(generated).toEqual(getMobileThemeVariables(themeId, appearance));
      for (const platform of ["ios", "android"]) {
        const variables = getMobileThemeRuntimeVariables(themeId, appearance, platform);
        const sheet = variables["--color-sheet-solid"];
        const group = variables["--color-grouped-card"];
        expect(
          contrastRatio(group, sheet),
          `${platform} ${appearance}: grouped surface on sheet`,
        ).toBeGreaterThanOrEqual(1.025);
        for (const role of [
          "--color-foreground",
          "--color-foreground-secondary",
          "--color-foreground-muted",
          "--color-placeholder",
          "--color-primary-text",
        ] as const) {
          expect(
            contrastRatio(variables[role], group),
            `${platform} ${appearance}: ${role} on grouped surface`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        if (platform === "android") {
          const header = flattenThemeColor(variables["--color-header"], sheet);
          for (const role of ["--color-header-foreground", "--color-foreground-muted"] as const) {
            expect(
              contrastRatio(variables[role], header),
              `${appearance}: ${role} on Android header`,
            ).toBeGreaterThanOrEqual(4.5);
          }
          if (appearance === "dark") {
            for (const surface of [variables["--color-screen"], header]) {
              expect(
                contrastRatio(group, surface),
                `dark grouped surface on Android ${surface}`,
              ).toBeGreaterThanOrEqual(1.2);
            }
          }
        }
        const selected = variables["--color-thread-selected"];
        expect(
          contrastRatio(selected, flattenThemeColor(variables["--color-drawer"], sheet)),
          `${platform} ${appearance}: selected row on drawer`,
        ).toBeGreaterThanOrEqual(1.2);
        for (const role of [
          "--color-thread-selected-foreground",
          "--color-thread-selected-foreground-muted",
        ] as const) {
          expect(
            contrastRatio(variables[role], selected),
            `${platform} ${appearance}: ${role} on selected row`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        expect(
          contrastRatio(variables["--color-foreground-muted"], variables["--color-secondary"]),
          `${platform} ${appearance}: muted label on secondary surface`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("migrates one theme choice to both appearances and preserves independent choices", () => {
    expect(resolveMobileThemeIds({ themeId: "grove" })).toEqual({
      light: "grove",
      dark: "grove",
    });
    expect(
      resolveMobileThemeIds({ themeId: "grove", lightThemeId: "iris", darkThemeId: "ocean" }),
    ).toEqual({ light: "iris", dark: "ocean" });
    expect(resolveMobileThemeIds({ themeId: "grove", lightThemeId: "missing" })).toEqual({
      light: DEFAULT_MOBILE_THEME_ID,
      dark: "grove",
    });
  });
});

it("keeps custom palettes intact when switching in and out of the iOS workspace", () => {
  const colors = getMobileThemeRuntimeVariables(DEFAULT_MOBILE_THEME_ID, "dark", "ios");
  expect(ios.getMobileThemeColors(DEFAULT_MOBILE_THEME_ID, "dark").terminalBackground).toBe(
    "#15141b",
  );
  expect(ios.getMobileThemePreviewColors(DEFAULT_MOBILE_THEME_ID, "dark").canvas).toBe(
    colors["--color-screen"],
  );
  expect(ios.getMobileThemeColors("grove", "dark").accent).toBe(
    getThemeColorsForAppearance(
      BUILT_IN_THEMES.find((t) => t.id === "grove")!,
      "dark",
    )?.accent,
  );
  expect(colors["--color-screen"]).toBe("#141319");
  expect(colors["--color-primary"]).toBe("#ff804b");
  expect(getMobileThemeRuntimeVariables("grove", "dark", "ios")["--color-primary"]).toBe(
    getMobileThemeVariables("grove", "dark")["--color-primary"],
  );
  expect(
    getMobileThemeRuntimeVariables(DEFAULT_MOBILE_THEME_ID, "dark", "android")["--color-primary"],
  ).toBe(readDefaultMobileThemeVariables("dark")["--color-primary"]);
});

describe("custom mobile themes", () => {
  const steel = {
    id: "steel",
    name: "Steel",
    dark: { canvas: "#000000", accent: "#879bab", messageSurface: "#abccee" },
    light: { canvas: "#f2f4f6", accent: "#486274" },
  };

  it("restores named palettes and independent selections, dropping only damaged entries", () => {
    const first = saveCustomTheme(emptyCustomThemes, steel, "dark");
    const second = saveCustomTheme(first, { ...steel, id: "blue", name: "Blue" }, "light");
    const stored = JSON.parse(JSON.stringify(second));
    stored.items.push({ ...steel, id: "broken", dark: { canvas: "no", accent: "#123456" } });
    expect(readCustomThemes(stored)).toEqual(second);
    const edited = saveCustomTheme(second, { ...steel, name: "Slate" }, "dark");
    expect(edited.items.map((item) => item.name)).toEqual(["Slate", "Blue"]);
    expect(edited.dark).toBe("steel");
    expect(edited.light).toBe("blue");
    expect(removeCustomTheme(edited, "steel")).toEqual({
      items: [second.items[1]],
      dark: null,
      light: "blue",
    });
    expect(readCustomThemes({ ...stored, dark: "broken" }).dark).toBeNull();
  });

  it("keeps text readable when generated surfaces cross the midtone boundary", () => {
    for (const canvas of ["#686868", "#797979"]) {
      const colors = customThemeColors("dark", { canvas, accent: "#879bab" });
      expect(colors.canvas).toBe(canvas);
      for (const [text, surface] of [
        [colors.text, colors.surfaceRaised],
        [colors.messageForeground, colors.messageSurface],
        [colors.codeForeground, colors.codeBackground],
      ] as const)
        expect(contrastRatio(text, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps custom colors in the preview, primary actions, messages and terminal", () => {
    const colors = customThemeColors("dark", steel.dark);
    const variables = getMobileThemeRuntimeVariables("t3-code", "dark", "ios", colors);
    expect(variables["--color-screen"]).toBe("#000000");
    expect(variables["--color-primary"]).toBe("#879bab");
    expect(variables["--color-user-bubble"]).toBe("#abccee");
    expect(
      contrastRatio(variables["--color-user-bubble-foreground"], "#abccee"),
    ).toBeGreaterThanOrEqual(4.5);
    expect(getMobileTerminalTheme("t3-code", "dark", colors).cursorForeground).toBe("#879bab");
  });
});

it("receives shared themes without selecting them and clears only a deleted selection", () => {
  const colors = { canvas: "#112233", accent: "#aabbcc" };
  const theme = { id: "slate", name: "Slate", light: colors, dark: colors };
  const library = saveCustomTheme(emptyCustomThemes, theme, "dark");
  const items = [
    { ...theme, name: "Stone" },
    { ...theme, id: "new" },
  ];
  expect(replaceCustomThemeItems(library, items)).toEqual({ items, light: null, dark: "slate" });
  expect(replaceCustomThemeItems(library, [])).toEqual(emptyCustomThemes);
});
