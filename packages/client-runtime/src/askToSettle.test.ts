import { ProjectId } from "@lathe/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@lathe/contracts/providerInstance";
import type { ServerProvider, ServerProviderSkill } from "@lathe/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@lathe/contracts/settings";
import { expect, it } from "vite-plus/test";

import { ASK_TO_SETTLE_PROMPT, resolveAskToSettleMessage } from "./askToSettle.ts";

const instanceId = ProviderInstanceId.make("claudeAgent");
const projectId = ProjectId.make("project-1");
const settle = { name: "settle", path: "/skills/settle/SKILL.md", enabled: true };

const message = (input: {
  readonly skills?: ReadonlyArray<ServerProviderSkill>;
  readonly folderSkills?: ReadonlyArray<ServerProviderSkill>;
  readonly settlePrompt?: string;
  readonly projectPrompt?: string;
  readonly disabledSkills?: ReadonlyArray<string>;
}) => {
  const provider = {
    instanceId,
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: input.skills ?? [],
    workspaceSnapshots:
      input.folderSkills === undefined
        ? []
        : [
            {
              cwd: "/work/thread",
              checkedAt: "2026-01-01T00:00:00.000Z",
              slashCommands: [],
              skills: input.folderSkills,
            },
          ],
  } satisfies ServerProvider;
  return resolveAskToSettleMessage({
    providers: [provider],
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      settlePrompt: input.settlePrompt ?? "",
      disabledSkills: input.disabledSkills ?? [],
      projectSettingsOverrides:
        input.projectPrompt === undefined
          ? {}
          : { [projectId]: { settlePrompt: input.projectPrompt } },
    },
    instanceId,
    projectId,
    cwd: "/work/thread",
  });
};

it("invokes the settle skill when the thread's folder has one, over a saved prompt", () => {
  expect(message({ folderSkills: [settle], settlePrompt: "Saved" })).toBe("$settle");
});

it.each([
  ["disabled", { folderSkills: [{ ...settle, enabled: false }] }],
  ["only for the agent", { folderSkills: [{ ...settle, userInvocable: false }] }],
  ["absent from this folder", { skills: [settle], folderSkills: [] }],
  ["turned off in Lathe's settings", { folderSkills: [settle], disabledSkills: ["Settle"] }],
  ["named differently", { folderSkills: [{ ...settle, name: "settle-up" }] }],
])("sends the saved prompt when the skill is %s", (_, skills) => {
  expect(message({ ...skills, settlePrompt: "Saved" })).toBe("Saved");
});

it("prefers the project's saved prompt, and an empty one restores the built-in prompt", () => {
  expect(message({ settlePrompt: "Saved", projectPrompt: "Project" })).toBe("Project");
  expect(message({ settlePrompt: "Saved", projectPrompt: "" })).toBe(ASK_TO_SETTLE_PROMPT);
});

it("sends the built-in prompt before the server's config loads", () => {
  expect(
    resolveAskToSettleMessage({
      providers: null,
      settings: null,
      instanceId,
      projectId,
      cwd: null,
    }),
  ).toBe(ASK_TO_SETTLE_PROMPT);
});
