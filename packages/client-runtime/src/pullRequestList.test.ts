import { describe, expect, it } from "@effect/vitest";
import { ProjectId, EnvironmentId } from "@lathe/contracts/baseSchemas";
import type { PullRequestListEntry, PullRequestListInput } from "@lathe/contracts/pullRequest";
import { SourceControlProviderKind } from "@lathe/contracts/sourceControl";
import * as Schema from "effect/Schema";

import {
  DEFAULT_PR_LIST_CONTROLS,
  filterPullRequestList,
  PullRequestListControls,
  pullRequestProjectTargets,
  pullRequestTargetIncludes,
  pullRequestViewMatches,
  toggledPullRequestProject,
  withoutScratchProjectScope,
} from "./pullRequestList.ts";

const decodeControls = Schema.decodeSync(PullRequestListControls);

function entry(
  number: number,
  createdAt: string,
  updatedAt: string,
  labels: ReadonlyArray<string> = [],
): PullRequestListEntry {
  return {
    provider: SourceControlProviderKind.make("github"),
    host: "github.com",
    projectId: ProjectId.make("project"),
    projectTitle: "code",
    repository: "lathe/code",
    number,
    title: `PR ${number}`,
    url: `https://github.com/lathe/code/pull/${number}`,
    author: null,
    headBranch: "feature",
    baseBranch: "main",
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    additions: 0,
    deletions: 0,
    createdAt,
    updatedAt,
    viewerReviewRequested: false,
    labels: labels.map((name) => ({ name, color: null })),
  };
}

const entries = [
  entry(1, "2026-01-03T00:00:00Z", "2026-02-01T00:00:00Z", ["Bug"]),
  entry(2, "2026-01-01T00:00:00Z", "2026-02-03T00:00:00Z"),
  entry(3, "2026-01-02T00:00:00Z", "not a date", ["docs"]),
];

const numbers = (controls: Partial<PullRequestListControls>, query = "") =>
  filterPullRequestList(
    entries,
    { ...DEFAULT_PR_LIST_CONTROLS, ...controls },
    {},
    query,
    new Set(),
  ).map((pullRequest) => pullRequest.number);

describe("filterPullRequestList", () => {
  it("routes updates to the right request when one server needs multiple project batches", () => {
    const environmentId = EnvironmentId.make("work");
    const projects = Array.from({ length: 101 }, (_, index) => ({
      environmentId,
      id: String(index).padStart(3, "0"),
    }));
    const targets = pullRequestProjectTargets<PullRequestListInput>(
      { ...DEFAULT_PR_LIST_CONTROLS, projects },
      [environmentId],
      { state: "open" },
    );
    const row = { environmentId, projectId: ProjectId.make("100") };
    expect(targets.filter((target) => pullRequestTargetIncludes(target, row))).toEqual([
      { environmentId, input: { state: "open", projectId: "100" } },
    ]);
  });

  it("requests only the selected projects on each server for lists and filter searches", () => {
    const projects = [
      { environmentId: "work", id: "docs" },
      { environmentId: "home", id: "site" },
      { environmentId: "work", id: "api" },
    ];
    const controls = { ...DEFAULT_PR_LIST_CONTROLS, projects };
    for (const input of [{ state: "open" }, { kind: "labels", query: "bug" }] as const) {
      expect(pullRequestProjectTargets(controls, ["home", "work", "other"], input)).toEqual([
        { environmentId: "home", input: { ...input, projectId: "site" } },
        { environmentId: "work", input: { ...input, projectIds: ["api", "docs"] } },
      ]);
      expect(pullRequestProjectTargets(DEFAULT_PR_LIST_CONTROLS, ["home"], input)).toEqual([
        { environmentId: "home", input },
      ]);
    }
  });

  it("extends a saved single project and compares saved views by selection, independent of order", () => {
    const work = { environmentId: "work", id: "code" };
    const home = { environmentId: "home", id: "code" };
    const legacy = {
      ...DEFAULT_PR_LIST_CONTROLS,
      projectId: work.id,
      projectEnvironmentId: work.environmentId,
    };
    const scope = (controls: PullRequestListControls) => ({
      environmentId: null,
      query: "",
      controls,
    });
    const both = decodeControls(toggledPullRequestProject(legacy, home));
    expect(both.projects).toEqual([work, home]);
    expect(pullRequestViewMatches(scope(both), scope(legacy))).toBe(false);
    expect(pullRequestViewMatches(scope(both), scope({ ...both, projects: [home, work] }))).toBe(
      true,
    );
    expect(
      pullRequestViewMatches(scope(toggledPullRequestProject(both, home)), scope(legacy)),
    ).toBe(true);
    expect(withoutScratchProjectScope(both, [{ ...work, isScratch: true }]).projects).toEqual([
      home,
    ]);
    expect(toggledPullRequestProject(both, null)).toEqual(DEFAULT_PR_LIST_CONTROLS);
    expect(toggledPullRequestProject(legacy, work)).toEqual(DEFAULT_PR_LIST_CONTROLS);
  });

  it("matches any selected project without mixing project ids across environments", () => {
    const rows = entries.map((row, index) => ({
      ...row,
      environmentId: index === 0 ? "work" : "home",
      projectId: ProjectId.make(index === 1 ? "docs" : "code"),
    }));
    const controls = {
      ...DEFAULT_PR_LIST_CONTROLS,
      projects: [
        { environmentId: "work", id: "code" },
        { environmentId: "home", id: "docs" },
      ],
    };
    expect(filterPullRequestList(rows, controls, {}, "", new Set())).toEqual([rows[1], rows[0]]);
  });

  it("orders by each sort mode, treating unparsable dates as oldest", () => {
    expect(numbers({ sort: "updated" })).toEqual([2, 1, 3]);
    expect(numbers({ sort: "oldest" })).toEqual([3, 1, 2]);
    expect(numbers({ sort: "created" })).toEqual([1, 3, 2]);
  });

  it("matches included and excluded labels case-insensitively", () => {
    expect(numbers({ filters: { labels: [["bug", "DOCS"]] } })).toEqual([1, 3]);
    expect(numbers({}, "-label:BUG")).toEqual([2, 3]);
  });
});
