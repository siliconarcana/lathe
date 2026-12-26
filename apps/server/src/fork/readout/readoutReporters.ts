/**
 * Fork: readouts. Turns the output of a command run under `lathe readout run` into readout fields.
 * The first test runner whose output a line matches takes over for the rest of the run; until one
 * does, the latest line is the detail. Lines arrive with terminal escapes already removed.
 */
import type { ReadoutBars, ReadoutProgress, ReadoutStat } from "@lathe/contracts/readout";

export interface ReadoutReporterFields {
  readonly detail?: string;
  readonly progress?: ReadoutProgress;
  readonly stats?: ReadonlyArray<ReadoutStat>;
  readonly bars?: ReadoutBars;
}

interface Runner {
  /** True when the line belonged to this runner, which then has new fields. */
  readonly line: (text: string) => boolean;
  readonly fields: () => ReadoutReporterFields;
}

const DETAIL_MAX = 160;
const clip = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= DETAIL_MAX ? flat : `${flat.slice(0, DETAIL_MAX - 1)}…`;
};

const tally = (
  passed: number,
  failed: number,
  extra?: { readonly label: string; readonly value: number },
): ReadonlyArray<ReadoutStat> => [
  { label: "passed", value: passed, tone: "success" },
  failed > 0 ? { label: "failed", value: failed, tone: "error" } : { label: "failed", value: 0 },
  ...(extra === undefined || extra.value === 0 ? [] : [{ label: extra.label, value: extra.value }]),
];

// Log-spaced so one histogram reads well from a 5 ms unit file to a minute-long package.
const DURATION_EDGES_MS = [10, 30, 100, 300, 1_000, 3_000, 10_000];
const durationBins = () => {
  const counts = Array.from({ length: DURATION_EDGES_MS.length + 1 }, () => 0);
  return {
    add: (ms: number) => {
      const index = DURATION_EDGES_MS.findIndex((edge) => ms < edge);
      counts[index === -1 ? DURATION_EDGES_MS.length : index]! += 1;
    },
    bars: (): ReadoutBars | undefined =>
      counts.some((count) => count > 0)
        ? { values: [...counts], from: "10ms", to: "10s" }
        : undefined,
  };
};

const toMs = (value: string, unit: string) => Number(value) * (unit === "s" ? 1_000 : 1);

function vitestRunner(): Runner {
  const FILE =
    /^\s*([✓❯×↓])\s+(?:\|[^|]*\|\s+)?(\S+)\s+\((\d+) tests?([^)]*)\)(?:\s+(\d+(?:\.\d+)?)(ms|s))?/;
  const FAILED_TEST = /^\s*×\s+(.+?)(?:\s+\d+(?:\.\d+)?m?s)?$/;
  let files = 0;
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let detail: string | undefined;
  let failure: string | undefined;
  const bins = durationBins();
  return {
    line: (text) => {
      const file = FILE.exec(text);
      if (file !== null) {
        const tests = Number(file[3]);
        const fileFailed = Number(/(\d+) failed/.exec(file[4] ?? "")?.[1] ?? 0);
        const fileSkipped = Number(/(\d+) skipped/.exec(file[4] ?? "")?.[1] ?? 0);
        files += 1;
        failed += fileFailed;
        skipped += fileSkipped;
        passed += Math.max(0, tests - fileFailed - fileSkipped);
        if (file[5] !== undefined && file[6] !== undefined) bins.add(toMs(file[5], file[6]));
        detail = file[2];
        return true;
      }
      if (files === 0) return false;
      const failedTest = FAILED_TEST.exec(text);
      if (failedTest === null) return false;
      failure = `× ${failedTest[1]}`;
      return true;
    },
    fields: () => {
      const bars = bins.bars();
      return {
        progress: { value: files, unit: "files" },
        stats: tally(passed, failed, { label: "skipped", value: skipped }),
        ...(bars === undefined ? {} : { bars }),
        ...((failure ?? detail) === undefined ? {} : { detail: clip((failure ?? detail)!) }),
      };
    },
  };
}

function jestRunner(): Runner {
  const SUITE = /^\s*(PASS|FAIL)\s+(\S+)/;
  let passed = 0;
  let failed = 0;
  let detail: string | undefined;
  let failure: string | undefined;
  return {
    line: (text) => {
      const suite = SUITE.exec(text);
      if (suite === null) return false;
      if (suite[1] === "PASS") {
        passed += 1;
        detail = suite[2];
      } else {
        failed += 1;
        failure = `FAIL ${suite[2]}`;
      }
      return true;
    },
    fields: () => ({
      progress: { value: passed + failed, unit: "suites" },
      stats: tally(passed, failed),
      ...((failure ?? detail) === undefined ? {} : { detail: clip((failure ?? detail)!) }),
    }),
  };
}

function goRunner(): Runner {
  const PACKAGE = /^(ok|FAIL)\s+(\S+)\s+(?:(\d+(?:\.\d+)?)s|\(cached\))/;
  const NO_TESTS = /^\?\s+\S+\s+\[no test files\]/;
  const TEST = /^\s*--- (PASS|FAIL|SKIP): (\S+)/;
  let passed = 0;
  let failed = 0;
  let detail: string | undefined;
  let failure: string | undefined;
  let failedTest: string | undefined;
  const bins = durationBins();
  const finishPackage = (ok: boolean, name: string, seconds: number | undefined) => {
    if (seconds !== undefined) bins.add(seconds * 1_000);
    if (ok) {
      passed += 1;
      detail = `ok ${name}`;
    } else {
      failed += 1;
      failure = `FAIL ${name}${failedTest === undefined ? "" : ` ${failedTest}`}`;
    }
    failedTest = undefined;
  };
  const jsonEvent = (text: string) => {
    if (!text.startsWith("{")) return undefined;
    try {
      const event: unknown = JSON.parse(text);
      return typeof event === "object" && event !== null && "Action" in event && "Package" in event
        ? (event as { Action: string; Package: string; Test?: string; Elapsed?: number })
        : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    line: (text) => {
      const event = jsonEvent(text);
      if (event !== undefined) {
        if (event.Test !== undefined) {
          if (event.Action === "fail") failedTest = event.Test;
          return event.Action === "fail";
        }
        if (event.Action !== "pass" && event.Action !== "fail") return false;
        finishPackage(event.Action === "pass", event.Package, event.Elapsed);
        return true;
      }
      const finished = PACKAGE.exec(text);
      if (finished !== null) {
        finishPackage(
          finished[1] === "ok",
          finished[2]!,
          finished[3] === undefined ? undefined : Number(finished[3]),
        );
        return true;
      }
      const test = TEST.exec(text);
      if (test !== null) {
        if (test[1] === "FAIL") failedTest = test[2];
        return test[1] === "FAIL";
      }
      return NO_TESTS.test(text);
    },
    fields: () => {
      const bars = bins.bars();
      return {
        progress: { value: passed + failed, unit: "packages" },
        stats: tally(passed, failed),
        ...(bars === undefined ? {} : { bars }),
        ...((failure ?? detail) === undefined ? {} : { detail: clip((failure ?? detail)!) }),
      };
    },
  };
}

function cargoRunner(): Runner {
  const RUNNING = /^running (\d+) tests?$/;
  const TEST = /^test (\S+) \.\.\. (ok|FAILED|ignored)/;
  let total = 0;
  let passed = 0;
  let failed = 0;
  let ignored = 0;
  let detail: string | undefined;
  let failure: string | undefined;
  return {
    line: (text) => {
      const running = RUNNING.exec(text.trim());
      if (running !== null) {
        total += Number(running[1]);
        return true;
      }
      const test = TEST.exec(text.trim());
      if (test === null) return false;
      if (test[2] === "ok") passed += 1;
      else if (test[2] === "ignored") ignored += 1;
      else {
        failed += 1;
        failure = `FAILED ${test[1]}`;
      }
      detail = test[1];
      return true;
    },
    fields: () => ({
      progress: {
        value: passed + failed + ignored,
        ...(total > 0 ? { max: Math.max(total, passed + failed + ignored) } : {}),
        unit: "tests",
      },
      stats: tally(passed, failed, { label: "ignored", value: ignored }),
      ...((failure ?? detail) === undefined ? {} : { detail: clip((failure ?? detail)!) }),
    }),
  };
}

function pytestRunner(): Runner {
  const COLLECTED = /^collected \d+ items?/;
  const PROGRESS = /^(\S+)\s+([.FEsxX]+)\s+\[\s*(\d{1,3})%\]$/;
  const SUMMARY = /^=+ (.*\d+ (?:passed|failed|skipped|errors?).*) in [\d.]+s/;
  let percent: number | undefined;
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let detail: string | undefined;
  return {
    line: (text) => {
      const trimmed = text.trim();
      if (COLLECTED.test(trimmed)) return true;
      const progress = PROGRESS.exec(trimmed);
      if (progress !== null) {
        for (const outcome of progress[2]!) {
          if (outcome === ".") passed += 1;
          else if (outcome === "F" || outcome === "E") failed += 1;
          else skipped += 1;
        }
        percent = Number(progress[3]);
        detail = progress[1];
        return true;
      }
      const summary = SUMMARY.exec(trimmed);
      if (summary === null) return false;
      const count = (label: string) =>
        Number(new RegExp(`(\\d+) ${label}`).exec(summary[1]!)?.[1] ?? 0);
      passed = count("passed");
      failed = count("failed") + count("errors?");
      skipped = count("skipped");
      return true;
    },
    fields: () => ({
      ...(percent === undefined ? {} : { progress: { value: percent, max: 100, unit: "%" } }),
      stats: tally(passed, failed, { label: "skipped", value: skipped }),
      ...(detail === undefined ? {} : { detail: clip(detail) }),
    }),
  };
}

export interface ReadoutReporter {
  /** Reads one output line; true when the readout's fields changed. */
  readonly line: (text: string) => boolean;
  readonly fields: () => ReadoutReporterFields;
  /** True once a test runner has claimed the output. */
  readonly recognized: () => boolean;
}

export function createReadoutReporter(): ReadoutReporter {
  // A runner changes no state for a line it does not claim, so each can try every line.
  const candidates = [vitestRunner(), jestRunner(), goRunner(), cargoRunner(), pytestRunner()];
  let runner: Runner | undefined;
  let latest: string | undefined;
  return {
    line: (text) => {
      if (runner !== undefined) return runner.line(text);
      runner = candidates.find((candidate) => candidate.line(text));
      if (runner !== undefined) return true;
      const next = clip(text);
      if (next === "" || next === latest) return false;
      latest = next;
      return true;
    },
    fields: () => runner?.fields() ?? (latest === undefined ? {} : { detail: latest }),
    recognized: () => runner !== undefined,
  };
}
