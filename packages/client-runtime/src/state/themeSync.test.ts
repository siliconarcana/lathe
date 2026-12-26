import { EnvironmentId } from "@lathe/contracts/baseSchemas";
import { applySyncedLibrary, emptyLibrary } from "./themeSync.ts";
import { describe, expect, it } from "vite-plus/test";
import { mergeThemes } from "./themeSync.ts";

const light = { canvas: "#ffffff", accent: "#435566" };
const dark = { canvas: "#151515", accent: "#667788" };
const steel = { id: "steel", name: "Steel", light, dark };
const ice = { ...steel, id: "ice", name: "Ice" };

describe("custom theme synchronization", () => {
  it("combines initial libraries and reconciles offline edits without resurrecting deletions", () => {
    expect(mergeThemes([], [steel], [ice])).toEqual([ice, steel]);
    const edited = { ...steel, name: "Slate" };
    expect(mergeThemes([steel, ice], [edited, ice], [steel])).toEqual([edited]);
    expect(mergeThemes([steel, ice], [steel], [edited, ice])).toEqual([edited]);
    expect(mergeThemes([steel], [edited], [])).toEqual([]);
  });

  it("keeps concurrent edits to different colors and gives a conflicting remote edit priority", () => {
    const local = { ...steel, name: "Local", dark: { ...dark, accent: "#abcdef" } };
    const remote = { ...steel, name: "Remote", dark: { ...dark, canvas: "#010203" } };
    expect(mergeThemes([steel], [local], [remote])).toEqual([
      { ...remote, dark: { ...remote.dark, accent: local.dark.accent } },
    ]);
  });
});

it("settles on the same ordering and retains edits made while a save is in flight", () => {
  const sync = { environmentId: EnvironmentId.make("mac"), base: emptyLibrary };
  const sent = { sync, items: [steel] };
  const saved = { revision: 1, items: [ice, steel] };
  const first = applySyncedLibrary(sent, sent, saved);
  expect(first.items).toEqual(saved.items);
  const edited = { ...steel, name: "Changed" };
  expect(applySyncedLibrary({ sync, items: [edited] }, sent, saved).items).toEqual([ice, edited]);
  const switched = { ...sent, sync: { ...sync, environmentId: EnvironmentId.make("other") } };
  expect(applySyncedLibrary(switched, sent, saved)).toBe(switched);
});
