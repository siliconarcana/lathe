import type { Readout } from "@lathe/contracts/readout";
import { describe, expect, it } from "vite-plus/test";

import { applyReadoutFrame } from "./readoutFrames.ts";

const readout = (id: string, startedAt: string, value = 0): Readout => ({
  id,
  title: id,
  state: "running",
  progress: { value, max: 10 },
  startedAt,
  updatedAt: startedAt,
});

const A = readout("a", "2026-12-04T12:00:00.000Z");
const B = readout("b", "2026-12-04T12:00:05.000Z");

describe("applyReadoutFrame", () => {
  it("replaces everything with a snapshot, oldest first", () => {
    expect(applyReadoutFrame([A], { kind: "snapshot", readouts: [B, A] })).toEqual([A, B]);
  });

  it("updates a readout in place so the dock does not reorder", () => {
    const moved = { ...A, progress: { value: 4, max: 10 } };
    expect(applyReadoutFrame([A, B], { kind: "patch", upserts: [moved], removed: [] })).toEqual([
      moved,
      B,
    ]);
  });

  it("removes settled readouts before adding new ones", () => {
    const again = readout("a", "2026-12-04T12:01:00.000Z");
    expect(applyReadoutFrame([A, B], { kind: "patch", upserts: [again], removed: ["a"] })).toEqual([
      B,
      again,
    ]);
  });

  it("keeps the same array when nothing changed, so readers skip a render", () => {
    const state = [A, B];
    expect(applyReadoutFrame(state, { kind: "patch", upserts: [], removed: ["gone"] })).toBe(state);
  });
});
