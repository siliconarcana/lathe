import { RESERVED_THEME_IDS } from "@lathe/shared/themePalettes";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-i18n";
import type { createEnvironmentCatalogAtoms } from "./connections.ts";
import type { createServerEnvironmentAtoms } from "./server.ts";
import { runAtomCommand } from "./runtime.ts";
import { EnvironmentId } from "@lathe/contracts/baseSchemas";
import {
  SharedThemeLibrary,
  type SharedTheme,
  type SharedThemePalette,
} from "@lathe/contracts/settings";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

export const ThemeSync = Schema.Struct({
  environmentId: EnvironmentId,
  base: SharedThemeLibrary,
});
export type ThemeSync = typeof ThemeSync.Type;
export const emptyLibrary: SharedThemeLibrary = { revision: 0, items: [] };

function mergePalette(
  base: SharedThemePalette,
  local: SharedThemePalette,
  remote: SharedThemePalette,
) {
  const pick = (key: keyof SharedThemePalette) =>
    remote[key] === base[key] ? local[key] : remote[key];
  const messageSurface = pick("messageSurface");
  return {
    canvas: pick("canvas")!,
    accent: pick("accent")!,
    ...(messageSurface === undefined ? {} : { messageSurface }),
  };
}

// A missing previously shared id is a deletion. Concurrent edits merge by field, with
// the environment breaking ties so clients converge without relying on device clocks.
export function mergeThemes(
  base: readonly SharedTheme[],
  local: readonly SharedTheme[],
  remote: readonly SharedTheme[],
  preferLocal = false,
): readonly SharedTheme[] {
  const before = new Map(base.map((theme) => [theme.id, theme]));
  const device = new Map(local.map((theme) => [theme.id, theme]));
  const merged: SharedTheme[] = [];
  for (const theme of remote) {
    const previous = before.get(theme.id);
    const current = device.get(theme.id);
    device.delete(theme.id);
    if (!previous) merged.push(theme);
    else if (current) {
      const [first, second] = preferLocal ? [current, theme] : [theme, current];
      merged.push({
        id: theme.id,
        name: first.name === previous.name ? second.name : first.name,
        light: mergePalette(previous.light, second.light, first.light),
        dark: mergePalette(previous.dark, second.dark, first.dark),
      });
    }
  }
  for (const theme of device.values()) {
    if (!before.has(theme.id)) merged.push(theme);
  }
  return merged;
}

export interface LocalThemes {
  readonly sync: ThemeSync;
  readonly items: readonly SharedTheme[];
}

export function applySyncedLibrary(
  current: LocalThemes,
  sent: LocalThemes,
  saved: SharedThemeLibrary,
): LocalThemes {
  if (!Equal.equals(current.sync, sent.sync)) return current;
  return {
    sync: { environmentId: sent.sync.environmentId, base: saved },
    // A second edit may have arrived while the first was being acknowledged.
    items: Equal.equals(current.items, sent.items)
      ? saved.items
      : mergeThemes(sent.items, current.items, saved.items, true),
  };
}

export const themeSyncLabel = msg("Sync custom themes");
export const themeSyncOff = msg("This device only");
const themeSyncDescriptions = {
  ready: msg(
    "Share all custom theme names and colors with everyone on this environment. Your active theme stays on this device.",
  ),
  offline: msg("Offline. Changes will sync when this environment reconnects."),
  unsupported: msg("Update Lathe on this environment to sync themes."),
  denied: msg("You need permission to change settings on this environment."),
  failed: msg("Could not sync themes. Select the environment again to retry."),
  full: msg("The shared library can hold up to 128 themes."),
};

type Status = keyof typeof themeSyncDescriptions;

export function createThemeSync(options: {
  registry: AtomRegistry.AtomRegistry;
  catalog: Pick<ReturnType<typeof createEnvironmentCatalogAtoms>, "catalogValueAtom" | "stateAtom">;
  server: Pick<
    ReturnType<typeof createServerEnvironmentAtoms>,
    "configProjection" | "updateSettings"
  >;
  local: Atom.Atom<LocalThemes | null>;
  save: (sent: LocalThemes, saved: SharedThemeLibrary) => Promise<boolean>;
}) {
  const { registry, catalog, server } = options;
  const status = Atom.make<Status>("ready").pipe(Atom.keepAlive);
  const picker = Atom.make((get) => {
    const selected = get(options.local)?.sync.environmentId ?? null;
    const choices = [...get(catalog.catalogValueAtom).entries].flatMap(([id, entry]) =>
      entry.enabled || id === selected ? [{ id, label: entry.target.label }] : [],
    );
    return { selected, choices, description: themeSyncDescriptions[get(status)] };
  });
  const state = Atom.make((get) => {
    const local = get(options.local);
    if (!local) return "ready";
    const { environmentId } = local.sync;
    if (!get(catalog.catalogValueAtom).entries.get(environmentId)?.enabled) return "offline";
    const connection = get(catalog.stateAtom(environmentId));
    if (!AsyncResult.isSuccess(connection) || connection.value.phase !== "connected")
      return "offline";
    const projection = get(server.configProjection({ environmentId, input: {} }));
    if (!AsyncResult.isSuccess(projection) || projection.value.source !== "live") return "offline";
    const { config } = projection.value;
    if (!config.environment.capabilities?.themeLibrary) return "unsupported";
    if (!get(server.updateSettings.permissionAtom(environmentId))) return "denied";
    const library = config.settings.themeLibrary ?? emptyLibrary;
    if (library.revision < local.sync.base.revision) return "offline";
    return { local, library };
  }).pipe(Atom.withEquality(Equal.equals));

  let busy = false;
  let pending = false;
  let running = false;
  async function reconcile(): Promise<Status> {
    const input = registry.get(state);
    if (typeof input === "string") return input;
    const { local, library } = input;
    const { environmentId, base } = local.sync;
    if (Equal.equals(base, library) && Equal.equals(local.items, library.items)) return "ready";
    const items = mergeThemes(base.items, local.items, library.items);
    if (items.length > 128) return "full";
    if (items.some((item) => RESERVED_THEME_IDS.has(item.id))) return "failed";
    let saved = library;
    if (!Equal.equals(items, library.items)) {
      const result = await runAtomCommand(registry, server.updateSettings, {
        environmentId,
        input: { patch: { updateThemeLibrary: { revision: library.revision, items } } },
      });
      if (result._tag === "Failure" || !result.value.themeLibrary) return "failed";
      saved = result.value.themeLibrary;
      // A concurrent writer won. Its streamed revision triggers another three-way merge.
      if (!Equal.equals(saved.items, items)) return "ready";
    }
    if (!running || !Equal.equals(registry.get(options.local)?.sync, local.sync)) return "ready";
    return (await options.save(local, saved)) ? "ready" : "failed";
  }
  function schedule() {
    pending = true;
    if (busy) return;
    busy = true;
    queueMicrotask(async () => {
      pending = false;
      const next = running ? await reconcile().catch(() => "failed" as const) : "ready";
      if (running) registry.set(status, next);
      busy = false;
      if (pending && running) schedule();
    });
  }
  function start() {
    running = true;
    const unsubscribe = registry.subscribe(state, schedule, { immediate: true });
    return () => {
      running = false;
      unsubscribe();
    };
  }
  return { picker, start, retry: schedule };
}
