import { describe, expect, it } from "vite-plus/test";

import {
  executableFromCommand,
  parseDesktopEntryName,
  parseGioMimeHandlers,
  parseMacHandlers,
  parseRegQuery,
  parseStartMenuInternet,
} from "./SystemBrowserHandlers.ts";

describe("SystemBrowserHandlers", () => {
  it("lists macOS handlers without this app or a second install of one bundle", () => {
    const handlers = JSON.stringify([
      {
        path: "/Applications/Safari.app",
        bundleId: "com.apple.Safari",
        name: "Safari",
        isDefault: false,
        icon: "",
      },
      {
        path: "/Applications/Lathe.app",
        bundleId: "us.ainslies.t3code",
        name: "Lathe",
        isDefault: false,
        icon: "",
      },
      {
        path: "/Applications/Zen.app",
        bundleId: "app.zen-browser.zen",
        name: "Zen",
        isDefault: true,
        icon: "iVBORw0KGgo=",
      },
      {
        path: "/Volumes/Zen/Zen.app",
        bundleId: "app.zen-browser.zen",
        name: "Zen",
        isDefault: false,
        icon: "",
      },
    ]);
    const browsers = parseMacHandlers(handlers, "/Applications/Lathe.app/Contents/MacOS/Lathe");
    expect(
      browsers.map(({ id, name, isDefault, launch }) => ({ id, name, isDefault, launch })),
    ).toEqual([
      {
        id: "/Applications/Safari.app",
        name: "Safari",
        isDefault: false,
        launch: { command: "/usr/bin/open", args: ["-a", "/Applications/Safari.app"] },
      },
      {
        id: "/Applications/Zen.app",
        name: "Zen",
        isDefault: true,
        launch: { command: "/usr/bin/open", args: ["-a", "/Applications/Zen.app"] },
      },
    ]);
    expect(browsers.map((browser) => browser.iconImage)).toEqual([
      undefined,
      "data:image/png;base64,iVBORw0KGgo=",
    ]);
  });

  it("reads gio's handler list whatever language its headings are in", () => {
    const output = [
      "Standardanwendung für „x-scheme-handler/https“: firefox.desktop",
      "Registrierte Anwendungen:",
      "\tfirefox.desktop",
      "\tgoogle-chrome.desktop",
      "Empfohlene Anwendungen:",
      "\tgoogle-chrome.desktop",
      "\torg.chromium.Chromium.desktop",
      "",
    ].join("\n");
    expect(parseGioMimeHandlers(output)).toEqual({
      defaultId: "firefox.desktop",
      ids: ["firefox.desktop", "google-chrome.desktop", "org.chromium.Chromium.desktop"],
    });
  });

  it("names a desktop entry from its main section and skips hidden ones", () => {
    expect(
      parseDesktopEntryName(
        "[Desktop Entry]\nName=Firefox\nName[de]=Firefox-Browser\n[Desktop Action new-window]\nName=New Window\n",
      ),
    ).toBe("Firefox");
    expect(parseDesktopEntryName("[Desktop Entry]\nName=Helper\nNoDisplay=true\n")).toBeUndefined();
  });

  it("reads StartMenuInternet registrations and marks the user's https choice", () => {
    const machine = [
      "",
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome",
      "    (Standard)    REG_SZ    Google Chrome",
      "",
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome\\Capabilities",
      "    ApplicationName    REG_SZ    Google Chrome",
      "",
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome\\Capabilities\\URLAssociations",
      "    http    REG_SZ    ChromeHTML",
      "    https    REG_SZ    ChromeHTML",
      "",
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome\\shell\\open\\command",
      '    (Standard)    REG_SZ    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"',
      "",
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Microsoft Edge\\Capabilities",
      "    ApplicationName    REG_SZ    @C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe,-1",
      "",
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Microsoft Edge\\shell\\open\\command",
      '    (Default)    REG_SZ    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"',
      "",
    ].join("\r\n");
    const choice = [
      "",
      "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice",
      "    ProgId    REG_SZ    ChromeHTML",
      "",
    ].join("\r\n");
    const browsers = parseStartMenuInternet(
      parseRegQuery(machine),
      parseRegQuery(choice)[0]?.values.get("ProgId"),
      "C:\\Users\\me\\AppData\\Local\\Programs\\Lathe\\Lathe.exe",
    );
    expect(browsers.map(({ id, name, isDefault }) => ({ id, name, isDefault }))).toEqual([
      {
        id: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        name: "Google Chrome",
        isDefault: true,
      },
      {
        id: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        name: "Microsoft Edge",
        isDefault: false,
      },
    ]);
  });

  it("finds the executable in an unquoted command line", () => {
    expect(executableFromCommand("C:\\Program Files\\Mozilla Firefox\\firefox.exe -osint")).toBe(
      "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
    );
  });
});
