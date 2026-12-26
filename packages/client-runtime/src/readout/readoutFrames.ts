import type { Readout, ReadoutFrame } from "@lathe/contracts/readout";

const byStart = (left: Readout, right: Readout) => left.startedAt.localeCompare(right.startedAt);

/** Folds readout frames into the thread's running readouts, oldest first and stable in place. */
export function applyReadoutFrame(
  state: ReadonlyArray<Readout>,
  frame: ReadoutFrame,
): ReadonlyArray<Readout> {
  if (frame.kind === "snapshot") return [...frame.readouts].sort(byStart);
  const removed = new Set(frame.removed);
  const next = state.filter((readout) => !removed.has(readout.id));
  for (const readout of frame.upserts) {
    const index = next.findIndex((existing) => existing.id === readout.id);
    if (index === -1) next.push(readout);
    else next[index] = readout;
  }
  return next.length === state.length && next.every((readout, index) => readout === state[index])
    ? state
    : next;
}
