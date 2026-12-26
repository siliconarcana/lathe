import { runAtomCommand } from "@lathe/client-runtime/state/runtime";
import { applySyncedLibrary, createThemeSync } from "@lathe/client-runtime/state/theme-sync";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { environmentCatalog } from "../connection/catalog";
import { emptyCustomThemes, replaceCustomThemeItems } from "../lib/customThemes";
import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { serverEnvironment } from "./server";

export const themeSync = createThemeSync({
  registry: appAtomRegistry,
  catalog: environmentCatalog,
  server: serverEnvironment,
  local: Atom.make((get) => {
    const preferences = get(mobilePreferencesAtom);
    if (!AsyncResult.isSuccess(preferences) || !preferences.value.themeSync) return null;
    const { themeSync: sync, customThemes = emptyCustomThemes } = preferences.value;
    return { sync, items: customThemes.items };
  }),
  save: async (sent, saved) => {
    const result = await runAtomCommand(appAtomRegistry, saveMobilePreferences, {
      transform: ({ customThemes = emptyCustomThemes, themeSync: sync }) => {
        if (!sync) return {};
        const next = applySyncedLibrary({ sync, items: customThemes.items }, sent, saved);
        return {
          themeSync: next.sync,
          customThemes: replaceCustomThemeItems(customThemes, next.items),
        };
      },
    });
    return result._tag === "Success";
  },
});
