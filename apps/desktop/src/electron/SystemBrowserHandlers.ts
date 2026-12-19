import * as Schema from "effect/Schema";

export interface InstalledBrowser {
  readonly id: string;
  readonly name: string;
  readonly isDefault: boolean;
  /** PNG data URL, where the lookup itself returns the icon. */
  readonly iconImage?: string;
  /** A file whose icon Electron can read for the browser. */
  readonly iconPath?: string;
  readonly launch: { readonly command: string; readonly args: readonly string[] };
}

const MacHandlers = Schema.Array(
  Schema.Struct({
    path: Schema.String,
    bundleId: Schema.String,
    name: Schema.String,
    isDefault: Schema.Boolean,
    /** Base64 PNG; empty when AppKit could not draw it. */
    icon: Schema.String,
  }),
);
const decodeMacHandlers = Schema.decodeUnknownSync(Schema.fromJsonString(MacHandlers));

/** Keeps LaunchServices' order, drops this app and repeat installs of one bundle (a mounted DMG). */
export function parseMacHandlers(
  json: string,
  ownExecutablePath: string,
): readonly InstalledBrowser[] {
  const seenBundles = new Set<string>();
  const browsers: InstalledBrowser[] = [];
  for (const handler of decodeMacHandlers(json)) {
    if (ownExecutablePath.startsWith(`${handler.path}/`)) continue;
    if (handler.bundleId !== "") {
      if (seenBundles.has(handler.bundleId)) continue;
      seenBundles.add(handler.bundleId);
    }
    browsers.push({
      id: handler.path,
      name: handler.name,
      isDefault: handler.isDefault,
      ...(handler.icon === "" ? {} : { iconImage: `data:image/png;base64,${handler.icon}` }),
      launch: { command: "/usr/bin/open", args: ["-a", handler.path] },
    });
  }
  return browsers;
}

/** gio translates its headings, so read only the shape: the default ends line one, ids are tab-indented. */
export function parseGioMimeHandlers(output: string): {
  readonly defaultId: string | undefined;
  readonly ids: readonly string[];
} {
  const lines = output.split("\n");
  const defaultId = /(\S+\.desktop)\s*$/.exec(lines[0] ?? "")?.[1];
  const ids = new Set<string>();
  for (const line of lines.slice(1)) {
    const match = /^\t(\S+\.desktop)\s*$/.exec(line);
    if (match?.[1]) ids.add(match[1]);
  }
  return { defaultId, ids: [...ids] };
}

/** The unlocalized Name of a launchable [Desktop Entry]; undefined for hidden entries. */
export function parseDesktopEntryName(contents: string): string | undefined {
  let inEntry = false;
  let name: string | undefined;
  for (const raw of contents.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inEntry = line === "[Desktop Entry]";
      continue;
    }
    if (!inEntry) continue;
    if (line === "Hidden=true" || line === "NoDisplay=true") return undefined;
    if (name === undefined && line.startsWith("Name=")) name = line.slice("Name=".length).trim();
  }
  return name || undefined;
}

interface RegistryKey {
  readonly path: string;
  readonly values: ReadonlyMap<string, string>;
}

/** `reg query /s` output. The default value's name is localized, so it is stored as "". */
export function parseRegQuery(output: string): readonly RegistryKey[] {
  const keys: { path: string; values: Map<string, string> }[] = [];
  for (const raw of output.split(/\r?\n/)) {
    if (/^HKEY_/.test(raw)) {
      keys.push({ path: raw.trim(), values: new Map() });
      continue;
    }
    const match = /^ {4}(.*?) {4}REG_\w+(?: {4}(.*))?$/.exec(raw);
    const key = keys.at(-1);
    if (!match || !key) continue;
    const name = match[1] ?? "";
    key.values.set(/^\(.*\)$/.test(name) ? "" : name, (match[2] ?? "").trim());
  }
  return keys;
}

/** The executable at the start of a registry command line, quoted or not. */
export function executableFromCommand(command: string): string | undefined {
  const trimmed = command.trim();
  if (trimmed.startsWith('"')) {
    const end = trimmed.indexOf('"', 1);
    return end > 1 ? trimmed.slice(1, end) : undefined;
  }
  return /^(.+?\.exe)\b/i.exec(trimmed)?.[1] ?? (trimmed.split(/\s+/)[0] || undefined);
}

export function parseStartMenuInternet(
  keys: readonly RegistryKey[],
  defaultProgId: string | undefined,
  ownExecutablePath: string,
): readonly InstalledBrowser[] {
  const byClient = new Map<string, Map<string, RegistryKey>>();
  for (const key of keys) {
    const match = /\\StartMenuInternet\\([^\\]+)(?:\\(.*))?$/i.exec(key.path);
    if (!match?.[1]) continue;
    const clientKeys = byClient.get(match[1]) ?? new Map<string, RegistryKey>();
    clientKeys.set((match[2] ?? "").toLowerCase(), key);
    byClient.set(match[1], clientKeys);
  }
  const seen = new Set<string>();
  const browsers: InstalledBrowser[] = [];
  for (const [client, clientKeys] of byClient) {
    const command = clientKeys.get("shell\\open\\command")?.values.get("");
    const executable = command === undefined ? undefined : executableFromCommand(command);
    if (!executable) continue;
    const id = executable.toLowerCase();
    if (seen.has(id) || id === ownExecutablePath.toLowerCase()) continue;
    seen.add(id);
    const applicationName = clientKeys.get("capabilities")?.values.get("ApplicationName");
    // Resource references ("@C:\...dll,-123") need the shell to resolve them.
    const name =
      applicationName && !applicationName.startsWith("@") ? applicationName : client.trim();
    const httpsProgId = clientKeys.get("capabilities\\urlassociations")?.values.get("https");
    browsers.push({
      id: executable,
      name,
      isDefault: defaultProgId !== undefined && httpsProgId === defaultProgId,
      iconPath: executable,
      launch: { command: executable, args: [] },
    });
  }
  return browsers;
}
