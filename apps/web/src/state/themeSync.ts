import {
  applySyncedLibrary,
  createThemeSync,
  emptyLibrary,
  ThemeSync,
  type LocalThemes,
} from "@lathe/client-runtime/state/theme-sync";
import type { EnvironmentId } from "@lathe/contracts/baseSchemas";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { environmentCatalog } from "../connection/catalog";
import { refreshTheme } from "../hooks/useTheme";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readPortableThemes, storePortableThemes, subscribeToCustomThemes } from "../themePalette";
import { serverEnvironment } from "./server";

const key = "lathe:theme-sync:v1";
const decodeSync = Schema.decodeUnknownSync(Schema.fromJsonString(ThemeSync));

function read(): LocalThemes | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const sync = decodeSync(raw);
    return { sync, items: readPortableThemes(sync.base.items) };
  } catch {
    // Missing or damaged storage must never be interpreted as a deletion.
    return null;
  }
}

const local = Atom.make((get): LocalThemes | null => {
  const changed = () => get.setSelf(read());
  const unsubscribe = subscribeToCustomThemes(changed);
  const storage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) changed();
  };
  window.addEventListener("storage", storage);
  get.addFinalizer(() => {
    unsubscribe();
    window.removeEventListener("storage", storage);
  });
  return read();
});

export const themeSync = createThemeSync({
  registry: appAtomRegistry,
  catalog: environmentCatalog,
  server: serverEnvironment,
  local,
  save: async (sent, saved) => {
    const current = read();
    if (!current || !Equal.equals(current.sync, sent.sync)) return false;
    const next = applySyncedLibrary(current, sent, saved);
    if (!Equal.equals(current.items, next.items)) {
      if (!storePortableThemes(next.items)) return false;
      refreshTheme({ preservePreview: true });
    }
    window.localStorage.setItem(key, JSON.stringify(next.sync));
    appAtomRegistry.refresh(local);
    return true;
  },
});

export function selectThemeEnvironment(environmentId: EnvironmentId | null) {
  if (environmentId === null) window.localStorage.removeItem(key);
  else if (read()?.sync.environmentId !== environmentId) {
    window.localStorage.setItem(key, JSON.stringify({ environmentId, base: emptyLibrary }));
  }
  appAtomRegistry.refresh(local);
  themeSync.retry();
}
