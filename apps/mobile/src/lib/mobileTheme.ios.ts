import {
  DEFAULT_MOBILE_THEME_ID,
  getMobileThemeColors as sharedColors,
  getMobileThemePreviewColors as sharedPreview,
} from "@lathe/shared/mobileTheme";
import { LATHE_APPLE_COLORS } from "@lathe/shared/themePalettes";

export * from "@lathe/shared/mobileTheme";

export const getMobileThemeColors: typeof sharedColors = (id, appearance) =>
  id === DEFAULT_MOBILE_THEME_ID ? LATHE_APPLE_COLORS[appearance] : sharedColors(id, appearance);

export const getMobileThemePreviewColors: typeof sharedPreview = (id, appearance) => {
  if (id !== DEFAULT_MOBILE_THEME_ID) return sharedPreview(id, appearance);
  const { canvas, accent, messageAction } = LATHE_APPLE_COLORS[appearance];
  return { canvas, accent, messageAction };
};
