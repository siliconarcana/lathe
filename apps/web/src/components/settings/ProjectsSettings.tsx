import { AuthOrchestrationOperateScope } from "@lathe/contracts/auth";
import { EnvironmentId } from "@lathe/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { FolderOpenIcon, FolderPlusIcon, LayersIcon, Trash2Icon } from "lucide-react";

import { openCommandPalette } from "../../commandPaletteBus";
import { useEnvironments } from "../../state/environments";
import { useRemoveProjectMembers } from "../../hooks/useRemoveProjectMembers";
import { useEnvironmentsWithScope } from "../../state/session";
import { PageEmptyState } from "../PageEmptyState";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ProjectActionsSettings } from "./ProjectActionsSettings";
import { ProjectSettingsPanel } from "./ProjectSettingsPanel";
import { ProjectSyncSettings } from "./ProjectSyncSettings";
import { scopeProjectSettingsGroup } from "./ProjectSettingsPanel.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import {
  ALL_ENVIRONMENTS_VALUE,
  projectScopeMenuGroups,
  selectEnvironmentAxis,
} from "./settingsScopeAxis";
import { textDirection } from "~/textDirection";

/**
 * Sync imports into one environment's database, so it needs exactly one
 * machine. A single-environment selection names it, whether that came from the
 * environment axis or from an "all environments" scope with one machine in it;
 * a wider selection asks for a destination instead.
 */
function ProjectSyncSection() {
  const gt = useGT();
  const { scope, selectScope } = useSettingsScope();
  const { environments } = useEnvironments();
  const syncEnvironmentId = scope.environmentIds.length === 1 ? scope.environmentIds[0] : undefined;
  if (syncEnvironmentId)
    return <ProjectSyncSettings key={syncEnvironmentId} environmentId={syncEnvironmentId} />;
  return (
    <section
      aria-label={gt`Sync from another T3 install`}
      className="space-y-3 rounded-lg border border-border/60 p-4"
    >
      <div>
        <h3 className="text-sm font-medium">
          <T>Sync from another T3 install</T>
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          <T>
            Choose the machine running your fork. Projects and conversation history are imported
            from another T3 install on that machine.
          </T>
        </p>
      </div>
      <label className="flex flex-col items-start gap-1 text-xs text-muted-foreground">
        <T>Destination machine</T>
        <select
          value=""
          disabled={environments.length === 0}
          className="max-w-full rounded-md border border-input bg-background p-2 text-sm text-foreground"
          onChange={(event) => {
            if (event.target.value) selectScope({ machine: event.target.value });
          }}
        >
          <option value="" disabled>
            {environments.length === 0
              ? gt`Connect a machine to set up sync`
              : gt`Choose a machine`}
          </option>
          {environments.map((environment) => (
            <option key={environment.environmentId} value={environment.environmentId}>
              {environment.label}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

export function ProjectsSettings() {
  const gt = useGT();
  const { search: value, scope, selectScope, groups } = useSettingsScope();
  const unavailable =
    scope.kind === "unavailable" ? (
      <SettingsPageContainer>
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-muted-foreground">{scope.message}</p>
          {value.machine || value.checkout ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => selectScope(selectEnvironmentAxis(value, ALL_ENVIRONMENTS_VALUE))}
            >
              <LayersIcon />
              <T>Show all environments</T>
            </Button>
          ) : null}
        </div>
        <ImportProjectsSection />
      </SettingsPageContainer>
    ) : null;
  // Keep the panel mounted so it can follow members when regrouping changes the project key.
  const projectScope =
    scope.kind === "project" ||
    scope.kind === "checkout" ||
    (scope.kind === "unavailable" &&
      (scope.reason === "project-missing" || scope.reason === "checkout-missing"));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {value.project && projectScope ? (
        <ProjectSettingsPanel
          projectKey={value.project}
          environmentId={value.machine ? EnvironmentId.make(value.machine) : null}
          checkoutKey={value.checkout ?? null}
          unavailable={unavailable}
        />
      ) : unavailable ? (
        unavailable
      ) : (
        <SettingsPageContainer className="min-h-full">
          <div className="flex flex-1 flex-col justify-center gap-4">
            <PageEmptyState
              icon={<FolderOpenIcon />}
              title={gt`Choose a project`}
              description={gt`Choose a project to manage its name, icon, checkouts and actions.`}
            >
              <Button
                size="sm"
                variant="outline"
                onClick={() => openCommandPalette({ open: "add-project" })}
              >
                <FolderPlusIcon />
                <T>Add project</T>
              </Button>
            </PageEmptyState>
            <ImportProjectsSection />
            {projectScopeMenuGroups(groups, value).length > 0 ? (
              <SettingsSection title={gt`Your projects`} variant="plain">
                <ProjectList />
              </SettingsSection>
            ) : null}
            <ProjectActionsSettings />
            <ProjectSyncSection />
          </div>
        </SettingsPageContainer>
      )}
    </div>
  );
}

function ProjectList() {
  const gt = useGT();
  const { search, groups } = useSettingsScope();
  const removeProjectMembers = useRemoveProjectMembers();
  const editableIds = useEnvironmentsWithScope(
    groups.flatMap((group) => group.memberProjects),
    AuthOrchestrationOperateScope,
  );
  return (
    <SettingsScopeNotice
      inline
      target="project"
      renderProjectAction={(group) => {
        const members = group.memberProjects.filter(
          (member) => search.machine === undefined || member.environmentId === search.machine,
        );
        if (!members.every((member) => editableIds.has(member.environmentId))) return null;
        const scopedGroup = scopeProjectSettingsGroup(group, members);
        return (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-destructive"
                aria-label={gt`Remove ${{ name: scopedGroup.displayName }}`}
                onClick={() =>
                  void removeProjectMembers(members, scopedGroup, group.memberProjects)
                }
              />
            }
            label={
              members.length < group.memberProjects.length
                ? gt`Remove checkout`
                : gt`Remove project`
            }
          >
            <Trash2Icon />
          </SharedTooltipTrigger>
        );
      }}
    />
  );
}

/** Environment-wide, so it follows each page state's own content. */
function ImportProjectsSection() {
  const gt = useGT();
  const { environment } = useSettingsScope();
  if (!environment) return null;
  const title = gt`Import projects and their threads`;
  return (
    <SettingsSection title={title} hideTitle>
      <SettingsRow
        title={title}
        description={<span dir={textDirection(environment.label)}>{environment.label}</span>}
        control={
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/welcome" hash={`projects:${environment.environmentId}`} />}
          >
            <T context="verb, opens a page">Open</T>
          </Button>
        }
      />
    </SettingsSection>
  );
}
