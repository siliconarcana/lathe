import type { ClientSettings } from "@lathe/contracts/settings";
import { useSyncExternalStore } from "react";

import { resolveDiffThemeName } from "../lib/diffRendering";
import { getSyntaxThemePreview, subscribeSyntaxThemePreview } from "../lib/syntaxThemePreview";
import { subscribeToThemeSyntax } from "../themePalette";
import { useClientSettings } from "./useSettings";
import { useRenderedAppearance } from "./useTheme";

const selectSyntaxTheme = (settings: ClientSettings) => settings.syntaxTheme;
const getServerPreview = () => null;

/**
 * Highlights theme name for code surfaces: a theme a picker is previewing, else the
 * saved syntax theme, in the app's light or dark mode.
 */
export function useDiffThemeName() {
  const resolvedTheme = useRenderedAppearance();
  const syntaxTheme = useClientSettings(selectSyntaxTheme);
  const preview = useSyncExternalStore(
    subscribeSyntaxThemePreview,
    getSyntaxThemePreview,
    getServerPreview,
  );
  const selected = preview ?? syntaxTheme;
  return useSyncExternalStore(subscribeToThemeSyntax, () =>
    resolveDiffThemeName(resolvedTheme, selected),
  );
}
