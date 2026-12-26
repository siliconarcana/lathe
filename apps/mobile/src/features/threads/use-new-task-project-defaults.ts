import { resolveFilesystemReadAccess } from "@lathe/client-runtime/state/filesystem";
import { isScratchProject } from "@lathe/client-runtime/state/projects";
import type { EnvironmentProject } from "@lathe/client-runtime/state/shell";
import type { ProjectReadFileResult } from "@lathe/contracts/project";
import { DEFAULT_SERVER_SETTINGS } from "@lathe/contracts/settings";
import { LATHE_PROJECT_FILE_NAME } from "@lathe/contracts/latheProjectFile";
import { resolveNewThreadEnvMode, resolveProjectSettings } from "@lathe/shared/projectSettings";
import { parseLatheProjectFile } from "@lathe/shared/latheProjectFile";

import { useMessages } from "gt-react-native";

import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentConnection } from "../../state/presentation";
import { useProjectHasThreads } from "../../state/project-has-threads";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession } from "../../state/session";

/**
 * A project's new-task defaults: server settings merged with its lathe.json. The
 * new-task flow and the home pending-drafts list both read the default
 * workspace mode here, so a draft that never picked one shows what it sends.
 * Every read is a shared per-environment or per-project atom.
 */
export function useNewTaskProjectDefaults(project: EnvironmentProject | null) {
  const m = useMessages();
  const serverConfig = useEnvironmentServerConfig(project?.environmentId ?? null);
  const isScratch =
    project !== null && isScratchProject(project, serverConfig?.scratchWorkspaceRoot);
  const hasWorkspace = project !== null && project.workspaceRoot !== "";
  const fileAccessSession = useEnvironmentQuery(
    hasWorkspace ? environmentSession.sessionStateAtom(project.environmentId) : null,
  );
  const fileEnvironment = useEnvironmentConnection(project?.environmentId ?? null);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.connection,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    m,
  );
  const fileAccessPending = hasWorkspace && fileAccess.isPending;
  const latheProjectFileQuery = useEnvironmentQuery(
    fileAccess.canReadFiles && hasWorkspace
      ? projectEnvironment.readFile({
          environmentId: project.environmentId,
          input: {
            cwd: project.workspaceRoot,
            relativePath: LATHE_PROJECT_FILE_NAME,
            allowMissing: true,
          },
        })
      : null,
  );
  const latheProjectFileData = latheProjectFileQuery.data as ProjectReadFileResult | null;
  const latheProjectFile =
    latheProjectFileData === null ||
    latheProjectFileData.exists === false ||
    latheProjectFileData.truncated
      ? null
      : parseLatheProjectFile(latheProjectFileData.contents);
  const projectSettings = resolveProjectSettings(
    serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    project?.id ?? null,
    project,
    latheProjectFile,
  );
  const projectHasThreads = useProjectHasThreads(project);
  const defaultWorkspaceMode = isScratch
    ? "local"
    : resolveNewThreadEnvMode({
        projectSettings,
        workspaceRoot: project?.workspaceRoot ?? null,
        newProjectsRoot: serverConfig?.newProjectsRoot,
        projectHasThreads,
      });
  // While lathe.json loads, the environment default is provisional; lathe.json may replace it.
  const defaultWorkspaceModeSettled =
    projectSettings.sources.defaultThreadEnvMode !== "environment" ||
    (!latheProjectFileQuery.isPending && !fileAccessPending);
  const retryFailedProjectFile = () => {
    if (latheProjectFileQuery.error !== null && !latheProjectFileQuery.isPending) {
      latheProjectFileQuery.refresh();
    }
  };
  return {
    serverConfig,
    isScratch,
    projectSettings,
    defaultWorkspaceMode,
    defaultWorkspaceModeSettled,
    retryFailedProjectFile,
  };
}
