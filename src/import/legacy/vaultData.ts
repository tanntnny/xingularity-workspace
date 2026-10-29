import fs from 'node:fs/promises'
import path from 'node:path'
import { isObjectWorkspace } from './workspaceFormat'

export const VAULT_SYSTEM_DIRNAME = '.xingularity'
export const LEGACY_VAULT_SYSTEM_DIRNAME = '.appmeta'
export const VAULT_NOTEBOOKS_DIRNAME = 'notebooks'
export const VAULT_FLEETING_DIRNAME = 'fleeting'
export const LEGACY_VAULT_NOTES_DIRNAME = 'notes'
export const VAULT_ATTACHMENTS_DIRNAME = 'attachments'
export const VAULT_PROJECTS_DIRNAME = 'projects'
export const VAULT_TASKS_DIRNAME = 'tasks'
export const VAULT_CALENDAR_DIRNAME = 'calendar'
export const VAULT_WEEKLY_PLAN_DIRNAME = 'weekly-plan'
export const VAULT_SUBSCRIPTIONS_DIRNAME = 'subscriptions'
export const VAULT_SCHEDULES_DIRNAME = 'schedules'
export const VAULT_AGENT_DIRNAME = 'agent'
export const VAULT_EXCALIDRAW_DIRNAME = 'excalidraw'
export const VAULT_RESOURCES_DIRNAME = 'resources'
export const VAULT_RESOURCES_FILE_NAME = 'resources.json'
export const VAULT_RELATIONS_FILE_NAME = 'relations.json'
export const VAULT_LOCATORS_FILE_NAME = 'locators.json'
export const VAULT_SETTINGS_FILE_NAME = 'settings.json'
export const VAULT_MIGRATIONS_FILE_NAME = 'migrations.json'

export interface VaultMigrationState {
  version: 2
  copiedFromLegacyNotesAt?: string
  copiedFromLegacySystemAt?: string
}

export function getVaultSystemDir(rootPath: string): string {
  return path.join(rootPath, VAULT_SYSTEM_DIRNAME)
}

export function getLegacyVaultSystemDir(rootPath: string): string {
  return path.join(rootPath, LEGACY_VAULT_SYSTEM_DIRNAME)
}

export async function ensureVaultSystemDir(rootPath: string): Promise<string> {
  const dir = getVaultSystemDir(rootPath)
  await fs.mkdir(dir, { recursive: true })
  return dir
}

export function getVaultNotebooksDir(rootPath: string): string {
  return path.join(rootPath, isObjectWorkspace(rootPath) ? 'workspace' : VAULT_NOTEBOOKS_DIRNAME)
}

export function getVaultFleetingDir(rootPath: string): string {
  return path.join(rootPath, VAULT_FLEETING_DIRNAME)
}

export function getLegacyVaultNotesDir(rootPath: string): string {
  return path.join(rootPath, LEGACY_VAULT_NOTES_DIRNAME)
}

export function getVaultAttachmentsDir(rootPath: string): string {
  return path.join(rootPath, VAULT_ATTACHMENTS_DIRNAME)
}

export function getVaultProjectsDir(rootPath: string): string {
  return path.join(rootPath, VAULT_PROJECTS_DIRNAME)
}

export function getVaultTasksDir(rootPath: string): string {
  return path.join(rootPath, VAULT_TASKS_DIRNAME)
}

export function getVaultTaskPath(rootPath: string, taskId: string): string {
  return path.join(getVaultTasksDir(rootPath), `${encodeURIComponent(taskId)}.json`)
}

export function getVaultCalendarDir(rootPath: string): string {
  return path.join(rootPath, VAULT_CALENDAR_DIRNAME)
}

export function getVaultWeeklyPlanDir(rootPath: string): string {
  return path.join(rootPath, VAULT_WEEKLY_PLAN_DIRNAME)
}

export function getVaultSubscriptionsDir(rootPath: string): string {
  return path.join(rootPath, VAULT_SUBSCRIPTIONS_DIRNAME)
}

export function getVaultSchedulesDir(rootPath: string): string {
  return path.join(rootPath, VAULT_SCHEDULES_DIRNAME)
}

export function getVaultAgentDir(rootPath: string): string {
  return path.join(rootPath, VAULT_AGENT_DIRNAME)
}

export function getVaultExcalidrawDir(rootPath: string): string {
  return path.join(rootPath, VAULT_EXCALIDRAW_DIRNAME)
}

export function getVaultResourcesDir(rootPath: string): string {
  return path.join(rootPath, VAULT_RESOURCES_DIRNAME)
}

export function getVaultResourcesPath(rootPath: string): string {
  return path.join(getVaultResourcesDir(rootPath), VAULT_RESOURCES_FILE_NAME)
}

export function getVaultRelationsPath(rootPath: string): string {
  return path.join(getVaultResourcesDir(rootPath), VAULT_RELATIONS_FILE_NAME)
}

export function getVaultLocatorsPath(rootPath: string): string {
  return path.join(getVaultResourcesDir(rootPath), VAULT_LOCATORS_FILE_NAME)
}

export function getVaultSettingsPath(rootPath: string): string {
  return path.join(rootPath, VAULT_SETTINGS_FILE_NAME)
}

export function getLegacyVaultSettingsPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), VAULT_SETTINGS_FILE_NAME)
}

export function getVaultProjectPath(rootPath: string, projectId: string): string {
  return path.join(getVaultProjectsDir(rootPath), `${encodeURIComponent(projectId)}.json`)
}

export function getLegacyVaultProjectsPath(rootPath: string): string {
  return path.join(rootPath, 'projects.json')
}

export function getLegacyPageVaultProjectsPath(rootPath: string): string {
  return path.join(rootPath, 'projects', 'index.json')
}

export function getLegacyVaultProjectIconsPath(rootPath: string): string {
  return path.join(rootPath, 'project-icons.json')
}

export function getLegacySystemVaultProjectsPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), 'projects.json')
}

export function getVaultCalendarTasksPath(rootPath: string): string {
  return path.join(getVaultCalendarDir(rootPath), 'tasks.json')
}

export function getLegacyRootVaultCalendarTasksPath(rootPath: string): string {
  return path.join(rootPath, 'tasks.json')
}

export function getLegacyPageVaultCalendarTasksPath(rootPath: string): string {
  return path.join(rootPath, 'calendar', 'tasks.json')
}

export function getLegacySystemVaultCalendarTasksPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), 'tasks.json')
}

export function getVaultWeeklyPlanPath(rootPath: string): string {
  return path.join(getVaultWeeklyPlanDir(rootPath), 'state.json')
}

export function getLegacyRootVaultWeeklyPlanPath(rootPath: string): string {
  return path.join(rootPath, 'weekly-plan.json')
}

export function getLegacyPageVaultWeeklyPlanPath(rootPath: string): string {
  return path.join(rootPath, 'weekly-plan', 'state.json')
}

export function getLegacySystemVaultWeeklyPlanPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), 'weekly-plan.json')
}

export function getVaultSubscriptionsPath(rootPath: string): string {
  return path.join(getVaultSubscriptionsDir(rootPath), 'data.json')
}

export function getLegacyRootVaultSubscriptionsPath(rootPath: string): string {
  return path.join(rootPath, 'subscriptions.json')
}

export function getLegacyPageVaultSubscriptionsPath(rootPath: string): string {
  return path.join(rootPath, 'subscriptions', 'data.json')
}

export function getLegacySystemVaultSubscriptionsPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), 'subscriptions.json')
}

export function getVaultScheduleJobsPath(rootPath: string): string {
  return path.join(getVaultSchedulesDir(rootPath), 'jobs.json')
}

export function getVaultScheduleRunsPath(rootPath: string): string {
  return path.join(getVaultSchedulesDir(rootPath), 'runs.json')
}

export function getLegacyRootVaultScheduleJobsPath(rootPath: string): string {
  return path.join(rootPath, 'schedule-jobs.json')
}

export function getLegacyRootVaultScheduleRunsPath(rootPath: string): string {
  return path.join(rootPath, 'schedule-runs.json')
}

export function getLegacyPageVaultScheduleJobsPath(rootPath: string): string {
  return path.join(rootPath, 'schedules', 'jobs.json')
}

export function getLegacyPageVaultScheduleRunsPath(rootPath: string): string {
  return path.join(rootPath, 'schedules', 'runs.json')
}

export function getLegacySystemVaultScheduleJobsPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), 'schedule-jobs.json')
}

export function getLegacySystemVaultScheduleRunsPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), 'schedule-runs.json')
}

export function getVaultAgentChatsPath(rootPath: string): string {
  return path.join(getVaultAgentDir(rootPath), 'chats.json')
}

export function getVaultAgentRunsPath(rootPath: string): string {
  return path.join(getVaultAgentDir(rootPath), 'runs.json')
}

export function getLegacyRootVaultAgentChatsPath(rootPath: string): string {
  return path.join(rootPath, 'agent-chats.json')
}

export function getLegacyRootVaultAgentRunsPath(rootPath: string): string {
  return path.join(rootPath, 'agent-runs.json')
}

export function getLegacyPageVaultAgentChatsPath(rootPath: string): string {
  return path.join(rootPath, 'agent', 'chats.json')
}

export function getLegacyPageVaultAgentRunsPath(rootPath: string): string {
  return path.join(rootPath, 'agent', 'runs.json')
}

export function getLegacySystemVaultAgentChatsPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), 'agent-chats.json')
}

export function getLegacySystemVaultAgentRunsPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), 'agent-runs.json')
}

export function getVaultExcalidrawSessionsPath(rootPath: string): string {
  return path.join(getVaultExcalidrawDir(rootPath), 'sessions.json')
}

export function getLegacyRootVaultExcalidrawSessionsPath(rootPath: string): string {
  return path.join(rootPath, 'excalidraw-sessions.json')
}

export function getLegacySystemVaultExcalidrawSessionsPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), 'excalidraw-sessions.json')
}

export function getVaultIndexPath(rootPath: string): string {
  return path.join(rootPath, 'index.sqlite')
}

export function getVaultFileMapPath(rootPath: string): string {
  return path.join(rootPath, 'filemap.json')
}

export function getVaultConfigPath(rootPath: string): string {
  return path.join(rootPath, 'vault.json')
}

export function getLegacyVaultIndexPath(rootPath: string): string {
  return path.join(getLegacyVaultSystemDir(rootPath), 'index.sqlite')
}

export function getLegacyVaultFileMapPath(rootPath: string): string {
  return path.join(getLegacyVaultSystemDir(rootPath), 'filemap.json')
}

export function getLegacyVaultConfigPath(rootPath: string): string {
  return path.join(getLegacyVaultSystemDir(rootPath), 'vault.json')
}

export function getVaultMigrationsPath(rootPath: string): string {
  return path.join(rootPath, VAULT_MIGRATIONS_FILE_NAME)
}

export function getLegacyVaultMigrationsPath(rootPath: string): string {
  return path.join(getVaultSystemDir(rootPath), VAULT_MIGRATIONS_FILE_NAME)
}

export async function readVaultMigrations(rootPath: string): Promise<VaultMigrationState> {
  await fs.mkdir(rootPath, { recursive: true })
  try {
    const raw = await fs.readFile(getVaultMigrationsPath(rootPath), 'utf-8')
    const parsed = JSON.parse(raw) as Partial<VaultMigrationState>
    return {
      version: 2,
      copiedFromLegacyNotesAt:
        typeof parsed.copiedFromLegacyNotesAt === 'string'
          ? parsed.copiedFromLegacyNotesAt
          : undefined,
      copiedFromLegacySystemAt:
        typeof parsed.copiedFromLegacySystemAt === 'string'
          ? parsed.copiedFromLegacySystemAt
          : undefined
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }

    try {
      const legacyRaw = await fs.readFile(getLegacyVaultMigrationsPath(rootPath), 'utf-8')
      const parsed = JSON.parse(legacyRaw) as Partial<VaultMigrationState>
      const nextState: VaultMigrationState = {
        version: 2,
        copiedFromLegacyNotesAt:
          typeof parsed.copiedFromLegacyNotesAt === 'string'
            ? parsed.copiedFromLegacyNotesAt
            : undefined,
        copiedFromLegacySystemAt:
          typeof parsed.copiedFromLegacySystemAt === 'string'
            ? parsed.copiedFromLegacySystemAt
            : undefined
      }
      await writeVaultMigrations(rootPath, nextState)
      await deleteLegacyVaultPath(getLegacyVaultMigrationsPath(rootPath), rootPath)
      return nextState
    } catch (legacyError) {
      if ((legacyError as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw legacyError
      }
      return { version: 2 }
    }
  }
}

export async function writeVaultMigrations(
  rootPath: string,
  state: VaultMigrationState
): Promise<void> {
  await fs.mkdir(rootPath, { recursive: true })
  await fs.writeFile(getVaultMigrationsPath(rootPath), JSON.stringify(state, null, 2), 'utf-8')
}

export async function deleteLegacyVaultPath(targetPath: string, rootPath: string): Promise<void> {
  try {
    await fs.rm(targetPath, { force: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
    return
  }

  let currentDir = path.dirname(targetPath)
  const resolvedRoot = path.resolve(rootPath)

  while (currentDir.startsWith(resolvedRoot) && currentDir !== resolvedRoot) {
    try {
      await fs.rmdir(currentDir)
      currentDir = path.dirname(currentDir)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        currentDir = path.dirname(currentDir)
        continue
      }
      if (code === 'ENOTEMPTY' || code === 'EEXIST') {
        return
      }
      throw error
    }
  }
}
