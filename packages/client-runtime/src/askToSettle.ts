import type { ProjectId } from "@lathe/contracts/baseSchemas";
import type { ProviderInstanceId } from "@lathe/contracts/providerInstance";
import type { ServerProvider } from "@lathe/contracts/server";
import type { ServerSettings } from "@lathe/contracts/settings";
import { isSkillDisabled } from "@lathe/shared/agentTools";
import { resolveProjectSettings } from "@lathe/shared/projectSettings";

import { isProviderSkillUserInvocable, resolveProviderSkillsForCwd } from "./providerSkills.ts";

const SETTLE_SKILL = "settle";

/** Names the skill too, since the folder's skill list may not have loaded when this is sent. */
export const ASK_TO_SETTLE_PROMPT =
  'Can this thread be settled? Use a `settle` skill if one is available. If the requested work is complete and nothing needs follow-up, use lathe_thread_organize with action "settle" on this thread. Otherwise, leave it open and briefly explain what remains. Do not do further work.';

/** What "Settle if ready" sends: `$settle` if the thread can use that skill, else the saved or built-in prompt. */
export function resolveAskToSettleMessage(input: {
  readonly providers: ReadonlyArray<ServerProvider> | null | undefined;
  readonly settings: ServerSettings | null | undefined;
  readonly instanceId: ProviderInstanceId | null;
  readonly projectId: ProjectId | null;
  /** The thread's folder: its worktree, or the project's own checkout. */
  readonly cwd: string | null;
}): string {
  const settings =
    input.settings && resolveProjectSettings(input.settings, input.projectId).settings;
  const provider = input.providers?.find((candidate) => candidate.instanceId === input.instanceId);
  const hasSkill =
    provider !== undefined &&
    !isSkillDisabled(settings?.disabledSkills ?? [], SETTLE_SKILL) &&
    resolveProviderSkillsForCwd(provider, input.cwd).some(
      (skill) => skill.name === SETTLE_SKILL && isProviderSkillUserInvocable(skill),
    );
  if (hasSkill) return `$${SETTLE_SKILL}`;
  return settings?.settlePrompt || ASK_TO_SETTLE_PROMPT;
}
