import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import matter from 'gray-matter'
import type {
  CalendarTask,
  CalendarTaskType,
  CreateSubscriptionInput,
  Project,
  ProjectMeeting,
  ProjectMilestone,
  ProjectUpdate,
  ResourceInput,
  ResourceRelation,
  ResourceRef,
  SubscriptionRecord,
  TaskPriority,
  TaskStatus,
  WorkspaceView
} from '../src/shared/types'
import { normalizeCalendarEvent } from '../src/shared/calendarDomain'
import { createEmptyExcalidrawFileDocument } from '../src/shared/excalidrawFile'
import { normalizeProjectIcon } from '../src/shared/projectIcons'
import { normalizeResourceInput } from '../src/shared/resourceDomain'
import { buildSubscriptionRecord } from '../src/shared/subscriptions'
import { createWorkspaceView } from '../src/shared/workspaceViews'
import { CalendarStore } from '../src/main/calendarStore'
import { developmentVaultPath, resolveAppProfile } from '../src/main/appProfile'
import { ProjectStore } from '../src/main/projectStore'
import { ResourceStore } from '../src/main/resourceStore'
import { SubscriptionsStore } from '../src/main/subscriptionsStore'
import { TaskStore } from '../src/main/taskStore'
import { isObjectWorkspace } from '../src/main/workspaceFormat'
import { WorkspaceObjectStore } from '../src/main/workspaceObjectStore'
import {
  commitObjectFiles,
  readOptionalFile,
  withObjectOperation
} from '../src/main/workspaceObjectTransaction'

const SEED_MARKER = '.xingularity/development-sample-data.json'
const SAMPLE_TAG = 'development-sample'
const DAY_MS = 24 * 60 * 60 * 1000

interface TaskSeedDefinition {
  slug: string
  title: string
  description: string
  status: TaskStatus
  priority: TaskPriority
  taskType: CalendarTaskType
  dateOffset: number
  milestone: 'discovery' | 'prototype' | 'pilot'
  dependencies?: string[]
  estimateMinutes: number
}

interface ProjectSeedDefinition {
  slug: string
  name: string
  folderName: string
  description: string
  icon: string
  color: string
  tags: string[]
  tasks: TaskSeedDefinition[]
  updates: Array<{ status: ProjectUpdate['status']; markdown: string }>
  meeting: { type: ProjectMeeting['type']; outcome: ProjectMeeting['outcome']; markdown: string }
}

const projectDefinitions: ProjectSeedDefinition[] = [
  {
    slug: 'atlas-research-portal',
    name: 'Atlas Research Portal (Demo)',
    folderName: 'Atlas Research Portal (Demo)',
    description:
      'A fictional product team is building a searchable research portal for regional field teams. This sample project demonstrates milestones, task ownership, project updates, and linked source material.',
    icon: 'globe',
    color: '#38bdf8',
    tags: ['demo', 'product', 'research'],
    tasks: [
      {
        slug: 'confirm-outcomes',
        title: 'Confirm pilot outcomes',
        description: 'Agree on the decisions the pilot should help field teams make.',
        status: 'completed',
        priority: 'medium',
        taskType: 'assignment',
        dateOffset: -18,
        milestone: 'discovery',
        estimateMinutes: 90
      },
      {
        slug: 'interview-field-teams',
        title: 'Interview field teams',
        description:
          'Collect examples of the questions teams cannot answer with the current shared drive.',
        status: 'completed',
        priority: 'high',
        taskType: 'meeting',
        dateOffset: -11,
        milestone: 'discovery',
        estimateMinutes: 180
      },
      {
        slug: 'synthesize-research',
        title: 'Synthesize research themes',
        description: 'Group interview findings into search, access, and freshness themes.',
        status: 'completed',
        priority: 'high',
        taskType: 'deep-work',
        dateOffset: -5,
        milestone: 'discovery',
        dependencies: ['interview-field-teams'],
        estimateMinutes: 150
      },
      {
        slug: 'map-critical-journeys',
        title: 'Map critical research journeys',
        description: 'Document the paths from a field question to a trusted source.',
        status: 'in-progress',
        priority: 'high',
        taskType: 'deep-work',
        dateOffset: 2,
        milestone: 'prototype',
        dependencies: ['synthesize-research'],
        estimateMinutes: 180
      },
      {
        slug: 'prototype-first-release',
        title: 'Prototype first-release search',
        description: 'Create a testable search flow with source age and project context visible.',
        status: 'in-progress',
        priority: 'high',
        taskType: 'assignment',
        dateOffset: 6,
        milestone: 'prototype',
        dependencies: ['map-critical-journeys'],
        estimateMinutes: 240
      },
      {
        slug: 'validate-data-access',
        title: 'Validate sample data access',
        description: 'Confirm which fictional source collections can be used in the pilot.',
        status: 'blocked',
        priority: 'medium',
        taskType: 'follow-up',
        dateOffset: 4,
        milestone: 'prototype',
        estimateMinutes: 60
      },
      {
        slug: 'define-success-measures',
        title: 'Define pilot success measures',
        description: 'Choose a small set of answer-time, source-use, and confidence measures.',
        status: 'pending',
        priority: 'medium',
        taskType: 'assignment',
        dateOffset: 12,
        milestone: 'pilot',
        dependencies: ['map-critical-journeys'],
        estimateMinutes: 90
      },
      {
        slug: 'run-usability-round',
        title: 'Run usability review',
        description: 'Walk three fictional participants through the highest-value search tasks.',
        status: 'backlog',
        priority: 'medium',
        taskType: 'review',
        dateOffset: 19,
        milestone: 'pilot',
        dependencies: ['prototype-first-release'],
        estimateMinutes: 120
      },
      {
        slug: 'prepare-pilot-brief',
        title: 'Prepare pilot brief',
        description: 'Summarize scope, known risks, and the first two weeks of learning goals.',
        status: 'pending',
        priority: 'low',
        taskType: 'assignment',
        dateOffset: 31,
        milestone: 'pilot',
        dependencies: ['define-success-measures', 'run-usability-round'],
        estimateMinutes: 90
      }
    ],
    updates: [
      {
        status: 'on-track',
        markdown:
          '## Discovery complete\n\nThe sample interviews point to three recurring needs: finding the current answer, seeing who owns it, and knowing whether it is still reliable. The team is moving into journey mapping.\n\n### Next\n- Test the highest-volume research paths.\n- Keep source freshness visible in the first prototype.'
      },
      {
        status: 'at-risk',
        markdown:
          '## Prototype checkpoint\n\nSearch flow work is progressing, but access to two sample collections is still unresolved. The pilot date remains possible if the team agrees on a smaller initial source set this week.\n\n### Decision needed\nChoose whether the pilot can start with the approved public sample library.'
      }
    ],
    meeting: {
      type: 'planning',
      outcome: 'follow-up-needed',
      markdown:
        '## Agenda\n- Review field-team questions\n- Rank the first-release search paths\n- Confirm source access\n\n## Decisions\n- Show source age alongside every result.\n- Start with one region and expand after the usability round.\n\n## Follow-up\nThe research lead will propose a reduced pilot source set.'
    }
  },
  {
    slug: 'northstar-launch',
    name: 'Northstar Service Launch (Demo)',
    folderName: 'Northstar Service Launch (Demo)',
    description:
      'A fictional service team is preparing a staged launch for a new customer workspace. The records cover cross-functional readiness, support planning, launch measures, and a few realistic blockers.',
    icon: 'rocket',
    color: '#a78bfa',
    tags: ['demo', 'launch', 'operations'],
    tasks: [
      {
        slug: 'set-launch-criteria',
        title: 'Set launch decision criteria',
        description:
          'Define the evidence required to move from internal preview to a limited release.',
        status: 'completed',
        priority: 'high',
        taskType: 'assignment',
        dateOffset: -16,
        milestone: 'discovery',
        estimateMinutes: 75
      },
      {
        slug: 'map-support-journeys',
        title: 'Map support journeys',
        description: 'List likely first-week questions and route each to an accountable team.',
        status: 'completed',
        priority: 'medium',
        taskType: 'deep-work',
        dateOffset: -9,
        milestone: 'discovery',
        estimateMinutes: 120
      },
      {
        slug: 'draft-release-notes',
        title: 'Draft release notes',
        description: 'Explain the pilot scope and known limitations in plain language.',
        status: 'completed',
        priority: 'low',
        taskType: 'assignment',
        dateOffset: -4,
        milestone: 'discovery',
        dependencies: ['set-launch-criteria'],
        estimateMinutes: 60
      },
      {
        slug: 'close-privacy-review',
        title: 'Close privacy review',
        description: 'Resolve the sample-data retention question with the fictional review group.',
        status: 'blocked',
        priority: 'high',
        taskType: 'follow-up',
        dateOffset: 3,
        milestone: 'prototype',
        estimateMinutes: 90
      },
      {
        slug: 'rehearse-support-handoff',
        title: 'Rehearse support handoff',
        description: 'Practice triage for access, billing, and data-quality questions.',
        status: 'in-progress',
        priority: 'high',
        taskType: 'meeting',
        dateOffset: 7,
        milestone: 'prototype',
        dependencies: ['map-support-journeys'],
        estimateMinutes: 90
      },
      {
        slug: 'verify-launch-analytics',
        title: 'Verify launch analytics',
        description: 'Check that activation and task-completion events have clear definitions.',
        status: 'in-progress',
        priority: 'medium',
        taskType: 'review',
        dateOffset: 9,
        milestone: 'prototype',
        dependencies: ['set-launch-criteria'],
        estimateMinutes: 120
      },
      {
        slug: 'approve-limited-release',
        title: 'Approve limited release',
        description: 'Review open risks and decide whether the pilot cohort is ready.',
        status: 'pending',
        priority: 'high',
        taskType: 'meeting',
        dateOffset: 17,
        milestone: 'pilot',
        dependencies: ['close-privacy-review', 'verify-launch-analytics'],
        estimateMinutes: 45
      },
      {
        slug: 'publish-support-playbook',
        title: 'Publish support playbook',
        description: 'Prepare a concise first-response guide for the pilot support rotation.',
        status: 'backlog',
        priority: 'medium',
        taskType: 'assignment',
        dateOffset: 21,
        milestone: 'pilot',
        dependencies: ['rehearse-support-handoff'],
        estimateMinutes: 90
      },
      {
        slug: 'review-first-week',
        title: 'Review first-week signals',
        description: 'Compare pilot feedback with launch criteria and record the next decision.',
        status: 'pending',
        priority: 'medium',
        taskType: 'review',
        dateOffset: 35,
        milestone: 'pilot',
        dependencies: ['approve-limited-release'],
        estimateMinutes: 75
      }
    ],
    updates: [
      {
        status: 'at-risk',
        markdown:
          '## Readiness update\n\nThe support flow and release notes are drafted. The privacy review is the main dependency for the limited release, so the team is preparing a smaller cohort as a fallback.\n\n### Watch items\n- Sample-data retention decision.\n- Analytics event naming before the rehearsal.'
      },
      {
        status: 'on-track',
        markdown:
          '## Rehearsal update\n\nThe handoff rehearsal surfaced two missing response templates. Both are captured in the support playbook task. The launch review now has clear activation and task-completion measures.'
      }
    ],
    meeting: {
      type: 'review',
      outcome: 'decisions-made',
      markdown:
        '## Review\nThe team reviewed readiness across product, support, privacy, and analytics.\n\n## Decisions\n- Use a limited cohort for the first release.\n- Hold the final approval until the privacy review is recorded.\n- Revisit support load after the first week.'
    }
  },
  {
    slug: 'evergreen-knowledge-hub',
    name: 'Evergreen Knowledge Hub (Demo)',
    folderName: 'Evergreen Knowledge Hub (Demo)',
    description:
      'A fictional enablement team is organizing internal guidance into a maintained knowledge hub. This sample shows editorial ownership, content quality work, and measurable upkeep.',
    icon: 'book-open',
    color: '#4ade80',
    tags: ['demo', 'knowledge', 'enablement'],
    tasks: [
      {
        slug: 'inventory-guides',
        title: 'Inventory existing guides',
        description: 'Collect the sample onboarding, support, and operations guides.',
        status: 'completed',
        priority: 'medium',
        taskType: 'assignment',
        dateOffset: -20,
        milestone: 'discovery',
        estimateMinutes: 120
      },
      {
        slug: 'agree-content-owners',
        title: 'Agree content owners',
        description: 'Assign a fictional steward and review interval to each topic area.',
        status: 'completed',
        priority: 'high',
        taskType: 'assignment',
        dateOffset: -13,
        milestone: 'discovery',
        dependencies: ['inventory-guides'],
        estimateMinutes: 75
      },
      {
        slug: 'design-topic-taxonomy',
        title: 'Design topic taxonomy',
        description: 'Create a short taxonomy that matches how new team members ask questions.',
        status: 'completed',
        priority: 'medium',
        taskType: 'deep-work',
        dateOffset: -6,
        milestone: 'discovery',
        dependencies: ['inventory-guides'],
        estimateMinutes: 120
      },
      {
        slug: 'rewrite-onboarding-path',
        title: 'Rewrite onboarding path',
        description: 'Turn scattered links into a guided first-week learning path.',
        status: 'in-progress',
        priority: 'high',
        taskType: 'assignment',
        dateOffset: 5,
        milestone: 'prototype',
        dependencies: ['design-topic-taxonomy'],
        estimateMinutes: 180
      },
      {
        slug: 'add-review-reminders',
        title: 'Add review reminders',
        description: 'Agree on review intervals and a simple stale-content escalation.',
        status: 'in-progress',
        priority: 'medium',
        taskType: 'assignment',
        dateOffset: 8,
        milestone: 'prototype',
        dependencies: ['agree-content-owners'],
        estimateMinutes: 60
      },
      {
        slug: 'check-search-terms',
        title: 'Check sample search terms',
        description: 'Compare the sample taxonomy with a set of common onboarding questions.',
        status: 'pending',
        priority: 'medium',
        taskType: 'review',
        dateOffset: 13,
        milestone: 'prototype',
        dependencies: ['design-topic-taxonomy'],
        estimateMinutes: 90
      },
      {
        slug: 'publish-starter-collection',
        title: 'Publish starter collection',
        description: 'Prepare the initial set of reviewed guides for the pilot group.',
        status: 'backlog',
        priority: 'high',
        taskType: 'assignment',
        dateOffset: 22,
        milestone: 'pilot',
        dependencies: ['rewrite-onboarding-path'],
        estimateMinutes: 120
      },
      {
        slug: 'collect-reader-feedback',
        title: 'Collect reader feedback',
        description: 'Ask the pilot group which answers were hard to find or trust.',
        status: 'pending',
        priority: 'low',
        taskType: 'follow-up',
        dateOffset: 29,
        milestone: 'pilot',
        dependencies: ['publish-starter-collection'],
        estimateMinutes: 45
      },
      {
        slug: 'set-maintenance-review',
        title: 'Set maintenance review',
        description: 'Schedule the first content-health review and record owners for stale items.',
        status: 'pending',
        priority: 'medium',
        taskType: 'meeting',
        dateOffset: 38,
        milestone: 'pilot',
        dependencies: ['collect-reader-feedback'],
        estimateMinutes: 60
      }
    ],
    updates: [
      {
        status: 'on-track',
        markdown:
          '## Content inventory\n\nThe sample collection has been grouped into onboarding, operations, and product guidance. Ownership is now recorded for the highest-use topics.\n\n### Next\nRewrite the first-week path and test the topic names against real questions from the pilot group.'
      },
      {
        status: 'on-track',
        markdown:
          '## Editorial checkpoint\n\nThe onboarding path is taking shape. The team is pairing content review intervals with named owners so the hub stays useful after launch.'
      }
    ],
    meeting: {
      type: 'planning',
      outcome: 'decisions-made',
      markdown:
        '## Decisions\n- Use audience questions as the first level of the taxonomy.\n- Assign a named steward to every published guide.\n- Review high-use content quarterly and time-sensitive guidance monthly.\n\n## Action\nTest the starter collection with the next onboarding cohort.'
    }
  }
]

const resourceDefinitions: Array<{
  slug: string
  title: string
  projectSlugs: string[]
  topic: string
}> = [
  {
    slug: 'atlas-field-interview-synthesis',
    title: 'Field interview synthesis',
    projectSlugs: ['atlas-research-portal'],
    topic: 'research'
  },
  {
    slug: 'atlas-search-benchmark',
    title: 'Search benchmark notes',
    projectSlugs: ['atlas-research-portal'],
    topic: 'search'
  },
  {
    slug: 'atlas-accessibility-checklist',
    title: 'Portal accessibility checklist',
    projectSlugs: ['atlas-research-portal'],
    topic: 'accessibility'
  },
  {
    slug: 'atlas-pilot-source-catalog',
    title: 'Pilot source catalog',
    projectSlugs: ['atlas-research-portal', 'evergreen-knowledge-hub'],
    topic: 'sources'
  },
  {
    slug: 'northstar-release-brief',
    title: 'Limited release brief',
    projectSlugs: ['northstar-launch'],
    topic: 'launch'
  },
  {
    slug: 'northstar-support-playbook',
    title: 'First-week support playbook',
    projectSlugs: ['northstar-launch'],
    topic: 'support'
  },
  {
    slug: 'northstar-privacy-review',
    title: 'Sample-data privacy review',
    projectSlugs: ['northstar-launch', 'atlas-research-portal'],
    topic: 'privacy'
  },
  {
    slug: 'northstar-analytics-dictionary',
    title: 'Launch analytics dictionary',
    projectSlugs: ['northstar-launch'],
    topic: 'analytics'
  },
  {
    slug: 'evergreen-content-taxonomy',
    title: 'Knowledge hub topic taxonomy',
    projectSlugs: ['evergreen-knowledge-hub'],
    topic: 'taxonomy'
  },
  {
    slug: 'evergreen-onboarding-path',
    title: 'New team onboarding path',
    projectSlugs: ['evergreen-knowledge-hub'],
    topic: 'onboarding'
  },
  {
    slug: 'evergreen-search-rubric',
    title: 'Knowledge search quality rubric',
    projectSlugs: ['evergreen-knowledge-hub', 'atlas-research-portal'],
    topic: 'search'
  },
  {
    slug: 'evergreen-maintenance-guide',
    title: 'Content maintenance guide',
    projectSlugs: ['evergreen-knowledge-hub'],
    topic: 'maintenance'
  }
]

const subscriptionDefinitions: Array<{
  slug: string
  input: CreateSubscriptionInput
  renewalOffset: number
}> = [
  {
    slug: 'atlas-research-workbench',
    input: {
      name: 'Atlas Research Workbench (Sample)',
      provider: 'Demo vendor',
      category: 'Research',
      amount: 24,
      currency: 'USD',
      billingCycle: 'monthly',
      status: 'active',
      reviewFlag: 'none',
      tags: ['demo', 'team-tool'],
      notes: 'Fictional team research workspace. Sample record only.',
      renewalReminderDays: [7, 1]
    },
    renewalOffset: 4
  },
  {
    slug: 'northstar-design-kit',
    input: {
      name: 'Northstar Design Kit (Sample)',
      provider: 'Demo vendor',
      category: 'Design',
      amount: 180,
      currency: 'USD',
      billingCycle: 'yearly',
      status: 'active',
      reviewFlag: 'none',
      tags: ['demo', 'design'],
      notes: 'Fictional annual design resource used by the launch team.',
      renewalReminderDays: [30, 7]
    },
    renewalOffset: 12
  },
  {
    slug: 'evergreen-learning-library',
    input: {
      name: 'Evergreen Learning Library (Sample)',
      provider: 'Demo vendor',
      category: 'Education',
      amount: 42,
      currency: 'USD',
      billingCycle: 'monthly',
      status: 'active',
      reviewFlag: 'review',
      tags: ['demo', 'learning'],
      notes: 'Review usage after the first onboarding cohort.',
      renewalReminderDays: [7]
    },
    renewalOffset: 19
  },
  {
    slug: 'sample-analytics-suite',
    input: {
      name: 'Sample Analytics Suite',
      provider: 'Demo vendor',
      category: 'Analytics',
      amount: 360,
      currency: 'USD',
      billingCycle: 'yearly',
      status: 'active',
      reviewFlag: 'expensive',
      tags: ['demo', 'analytics'],
      notes: 'Fictional enterprise plan included to demonstrate annual billing and review flags.',
      renewalReminderDays: [30, 7]
    },
    renewalOffset: 27
  },
  {
    slug: 'sample-meeting-capture',
    input: {
      name: 'Sample Meeting Capture',
      provider: 'Demo vendor',
      category: 'Productivity',
      amount: 18,
      currency: 'USD',
      billingCycle: 'monthly',
      status: 'paused',
      reviewFlag: 'unused',
      tags: ['demo', 'paused'],
      notes: 'Paused sample subscription awaiting a team usage decision.',
      renewalReminderDays: [3]
    },
    renewalOffset: 34
  },
  {
    slug: 'sample-storage-plan',
    input: {
      name: 'Sample Storage Plan',
      provider: 'Demo vendor',
      category: 'Infrastructure',
      amount: 96,
      currency: 'USD',
      billingCycle: 'quarterly',
      status: 'active',
      reviewFlag: 'none',
      tags: ['demo', 'storage'],
      notes: 'Fictional quarterly storage plan for the demo workspace.',
      renewalReminderDays: [14, 3]
    },
    renewalOffset: 42
  }
]

interface SeedPlan {
  now: Date
  sampleFolder: string
  currentProjects: Project[]
  currentTasks: CalendarTask[]
  currentResources: Awaited<ReturnType<ResourceStore['read']>>
  currentSubscriptions: SubscriptionRecord[]
  currentCalendar: Awaited<ReturnType<CalendarStore['read']>>
  currentViews: WorkspaceView[]
  projects: Project[]
  tasks: CalendarTask[]
  resources: ResourceRef[]
  resourceRelations: ResourceRelation[]
  subscriptions: SubscriptionRecord[]
  calendarEvents: Awaited<ReturnType<CalendarStore['readEvents']>>
  views: WorkspaceView[]
  objectFiles: Record<string, string>
  counts: Record<string, number>
}

function defaultAppDataPath(): string {
  if (process.platform === 'darwin')
    return path.join(os.homedir(), 'Library', 'Application Support')
  if (process.platform === 'win32')
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  return process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share')
}

function defaultDevelopmentVaultPath(): string {
  const profile = resolveAppProfile({
    appDataPath: defaultAppDataPath(),
    isPackaged: false,
    rendererUrl: 'development-vault-seed'
  })
  if (!profile.development) throw new Error('Could not resolve the development app profile')
  return developmentVaultPath(profile.userDataPath)
}

function dateOnly(now: Date, offsetDays: number): string {
  const date = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

function timestamp(now: Date, offsetDays = 0): string {
  return new Date(now.getTime() + offsetDays * DAY_MS).toISOString()
}

function uniqueName(base: string, taken: Set<string>): string {
  let candidate = base
  let suffix = 2
  while (taken.has(candidate.toLocaleLowerCase())) candidate = `${base} ${suffix++}`
  taken.add(candidate.toLocaleLowerCase())
  return candidate
}

function buildProjects(now: Date, folders: string[]): Project[] {
  return projectDefinitions.map((definition, projectIndex) => {
    const id = `dev-sample-project-${definition.slug}`
    const createdAt = timestamp(now, -25 + projectIndex)
    const milestones: ProjectMilestone[] = [
      {
        id: `${id}-milestone-discovery`,
        title: 'Discovery and scope',
        endDate: dateOnly(now, -2),
        createdAt,
        updatedAt: timestamp(now, -2)
      },
      {
        id: `${id}-milestone-prototype`,
        title: 'Prototype review',
        endDate: dateOnly(now, 16 + projectIndex),
        createdAt,
        updatedAt: timestamp(now)
      },
      {
        id: `${id}-milestone-pilot`,
        title: 'Pilot checkpoint',
        endDate: dateOnly(now, 38 + projectIndex * 3),
        createdAt,
        updatedAt: timestamp(now)
      }
    ]
    const milestoneIds = {
      discovery: milestones[0].id,
      prototype: milestones[1].id,
      pilot: milestones[2].id
    }
    const taskIds = new Map(
      definition.tasks.map((task) => [task.slug, `dev-sample-task-${definition.slug}-${task.slug}`])
    )
    const tasks: CalendarTask[] = definition.tasks.map((task, taskIndex) => {
      const status = task.status
      return {
        id: taskIds.get(task.slug)!,
        title: task.title,
        description: task.description,
        projectId: id,
        milestoneId: milestoneIds[task.milestone],
        tags: [SAMPLE_TAG, definition.slug, task.milestone],
        date: dateOnly(now, task.dateOffset),
        completed: status === 'completed' || status === 'canceled',
        status,
        createdAt: timestamp(now, -20 + taskIndex),
        updatedAt: timestamp(now),
        priority: task.priority,
        taskType: task.taskType,
        reminders: [],
        estimateMinutes: task.estimateMinutes,
        ...(task.dependencies?.length
          ? { dependencyIds: task.dependencies.map((dependency) => taskIds.get(dependency)!) }
          : {})
      }
    })
    const taskDependencies = tasks.flatMap((task) =>
      (task.dependencyIds ?? []).map((dependsOnTaskId) => ({
        taskId: task.id,
        dependsOnTaskId,
        createdAt: timestamp(now)
      }))
    )
    const updates: ProjectUpdate[] = definition.updates.map((update, updateIndex) => ({
      id: `${id}-update-${updateIndex + 1}`,
      projectId: id,
      markdown: update.markdown,
      status: update.status,
      createdAt: timestamp(now, -7 + updateIndex * 4),
      updatedAt: timestamp(now)
    }))
    const meetings: ProjectMeeting[] = [
      {
        id: `${id}-meeting-planning`,
        projectId: id,
        markdown: definition.meeting.markdown,
        type: definition.meeting.type,
        outcome: definition.meeting.outcome,
        createdAt: timestamp(now, -3),
        updatedAt: timestamp(now)
      }
    ]
    return {
      id,
      name: definition.name,
      description: definition.description,
      summary: definition.description,
      folderPath: folders[projectIndex],
      state: 'active',
      startDate: dateOnly(now, -20),
      endDate: dateOnly(now, 48 + projectIndex * 4),
      tags: [...definition.tags, SAMPLE_TAG],
      updatedAt: timestamp(now),
      icon: normalizeProjectIcon(
        { set: 'lucide', glyph: definition.icon, color: definition.color },
        id
      ),
      milestones,
      tasks,
      taskDependencies,
      savedViews: [
        {
          id: `${id}-view-open-work`,
          name: 'Open sample work',
          filters: { statuses: ['pending', 'in-progress', 'blocked'] },
          createdAt,
          updatedAt: timestamp(now)
        }
      ],
      timeBudgetMinutes: 3_600 + projectIndex * 600,
      updates,
      meetings
    }
  })
}

function buildResources(now: Date, projectsBySlug: Map<string, Project>): ResourceRef[] {
  return resourceDefinitions.map((definition) => {
    const projectIds = definition.projectSlugs.map((slug) => {
      const project = projectsBySlug.get(slug)
      if (!project) throw new Error(`Missing sample project: ${slug}`)
      return project.id
    })
    const input: ResourceInput = {
      type: 'external',
      provider: 'web',
      kind: 'url',
      title: definition.title,
      canonicalUri: `https://${definition.slug}.example.invalid/sample/${definition.slug}`,
      externalProduct: 'generic',
      sourceOfTruth: 'external',
      access: 'read-only',
      projectIds,
      labels: [
        { key: 'sample', value: 'fictional' },
        { key: 'topic', value: definition.topic },
        { key: 'workspace', value: 'development' }
      ]
    }
    return normalizeResourceInput(input, timestamp(now))
  })
}

function buildResourceRelations(now: Date, resources: ResourceRef[]): ResourceRelation[] {
  return resources.flatMap((resource) =>
    (resource.projectIds ?? []).map((projectId) => ({
      id: `dev-sample-relation-${resource.id}-${projectId}`,
      type: 'project_contains_resource' as const,
      fromId: projectId,
      fromKind: 'project' as const,
      toId: resource.id,
      toKind: 'resource' as const,
      createdAt: timestamp(now),
      createdBy: 'system' as const,
      confidence: 'confirmed' as const,
      note: 'Fictional development-vault sample relationship.'
    }))
  )
}

function buildSubscriptions(now: Date): SubscriptionRecord[] {
  return subscriptionDefinitions.map(({ slug, input, renewalOffset }) => {
    const id = `dev-sample-subscription-${slug}`
    const eventId = `dev-sample-event-renewal-${slug}`
    const record = buildSubscriptionRecord(
      id,
      {
        ...input,
        nextRenewalAt: dateOnly(now, renewalOffset)
      },
      timestamp(now)
    )
    return { ...record, calendarEventId: eventId }
  })
}

function buildCalendarEvents(now: Date, projects: Project[], subscriptions: SubscriptionRecord[]) {
  const projectEvents = projects.flatMap((project, projectIndex) => {
    const offsets = [5 + projectIndex * 3, 16 + projectIndex * 2, 32 + projectIndex * 3]
    const titles = ['Sample planning review', 'Prototype checkpoint', 'Pilot decision']
    return offsets.map((offset, eventIndex) =>
      normalizeCalendarEvent(
        {
          id: `dev-sample-event-${project.id}-${eventIndex + 1}`,
          title: `${project.name.replace(' (Demo)', '')}: ${titles[eventIndex]}`,
          description: `Fictional all-day calendar entry for the ${project.name} development sample.`,
          allDay: true,
          start: dateOnly(now, offset),
          end: dateOnly(now, offset + 1),
          projectId: project.id,
          source: 'local',
          access: 'read-write',
          updatedAt: timestamp(now)
        },
        { now: timestamp(now) }
      )
    )
  })
  const renewalEvents = subscriptions.map((subscription) =>
    normalizeCalendarEvent(
      {
        id: subscription.calendarEventId,
        title: `${subscription.name} renewal`,
        description: `Fictional subscription renewal reminder. Sample amount: ${subscription.currency} ${subscription.amount}.`,
        allDay: true,
        start: subscription.nextRenewalAt!,
        end: dateOnly(new Date(`${subscription.nextRenewalAt}T00:00:00.000Z`), 1),
        source: 'local',
        access: 'read-write',
        updatedAt: timestamp(now)
      },
      { now: timestamp(now) }
    )
  )
  return [...projectEvents, ...renewalEvents]
}

function buildViews(
  now: Date,
  projectIds: string[],
  existingViews: WorkspaceView[]
): WorkspaceView[] {
  const tasks = createWorkspaceView('dev-sample-view-tasks', 'tasks', existingViews, timestamp(now))
  tasks.name = 'Demo: Active project work'
  tasks.config.projectIds = projectIds
  tasks.config.statuses = ['pending', 'in-progress', 'blocked']
  tasks.config.tags = [SAMPLE_TAG]

  const resources = createWorkspaceView(
    'dev-sample-view-resources',
    'resources',
    existingViews,
    timestamp(now)
  )
  resources.name = 'Demo: Project sources'
  resources.config.projectIds = projectIds
  resources.config.providers = ['web']

  const projects = createWorkspaceView(
    'dev-sample-view-projects',
    'projects',
    existingViews,
    timestamp(now)
  )
  projects.name = 'Demo: Active projects'
  if (projects.source === 'projects') {
    projects.config.states = ['active']
    projects.config.tags = [SAMPLE_TAG]
    projects.config.groupBy = 'state'
  }

  const calendar = createWorkspaceView(
    'dev-sample-view-calendar',
    'calendar',
    existingViews,
    timestamp(now)
  )
  calendar.name = 'Demo: Project timeline'
  if (calendar.source === 'calendar') calendar.config.calendarMode = 'month'

  const subscriptions = createWorkspaceView(
    'dev-sample-view-subscriptions',
    'subscriptions',
    existingViews,
    timestamp(now)
  )
  subscriptions.name = 'Demo: Subscription renewals'
  if (subscriptions.source === 'subscriptions') subscriptions.config.tags = ['demo']

  return [tasks, resources, projects, calendar, subscriptions]
}

function sampleNoteContent(title: string, now: Date, projects: Project[]): string {
  const projectNames = projects.map((project) => project.name.replace(' (Demo)', ''))
  const disclaimer =
    '> Fictional development-vault sample. Names, dates, links, and figures on this page are mock data.'
  const content: Record<string, string> = {
    'README.md': `# Development Vault Sample Data\n\n${disclaimer}\n\nThis vault is a populated showcase for the development build. It contains three linked projects, tasks with varied status and priority, project updates and meetings, fictional source links, subscription renewals, saved views, and diagrams.\n\n## Projects\n${projectNames.map((name) => `- ${name}`).join('\n')}\n\nSample schedule dates are relative to the day this seed is applied. External resources use the reserved invalid domain.`,
    '01 Product Brief.md': `# Research portal product brief\n\n${disclaimer}\n\n## Problem\nField teams spend too long reconciling notes, drive folders, and outdated guidance before making routine decisions.\n\n## First release\n- Search one curated source collection.\n- Show owner, project, and source age beside each result.\n- Capture an unanswered question for follow-up.\n\n## Pilot audience\nA small, fictional regional operations cohort.\n\n## Success signal\nParticipants can find a trusted answer and explain why they trust it.`,
    '02 Research Synthesis.md': `# Field research synthesis\n\n${disclaimer}\n\n## Themes\n1. **Find the current answer:** people search by task and situation, not by department folder.\n2. **Understand ownership:** an answer without a steward is difficult to trust.\n3. **See freshness:** participants want a review date and a clear stale-content signal.\n\n## Representative question\n“What should I do when a sample shipment arrives with a missing inspection record?”\n\n## Open question\nWhich source sets can be included in a limited pilot without creating an access surprise?`,
    '03 Product Roadmap.md': `# Sample roadmap\n\n${disclaimer}\n\n| Phase | Target | Exit evidence |\n|---|---|---|\n| Discovery | ${dateOnly(now, -2)} | Priority questions and owners recorded |\n| Prototype | ${dateOnly(now, 16)} | Search and freshness cues reviewed |\n| Pilot | ${dateOnly(now, 38)} | Limited cohort can find trusted answers |\n\nDates are generated relative to seed day so the timeline stays useful when the vault is recreated.`,
    '04 Experience Principles.md': `# Experience principles\n\n${disclaimer}\n\n- Show the source before asking someone to trust an answer.\n- Keep the next action clear when a result is stale or unavailable.\n- Use the team's language for tasks and topics.\n- Make uncertainty visible instead of implying complete coverage.\n- Prefer a small maintained collection to a large unowned one.`,
    '05 Launch Checklist.md': `# Limited release checklist\n\n${disclaimer}\n\n## Product\n- [x] Pilot outcomes written down\n- [ ] First-release search flow reviewed\n- [ ] Source age visible in results\n\n## Operations\n- [ ] Privacy review closed\n- [ ] Support handoff rehearsed\n- [ ] Escalation owner named\n\n## Learning\n- [ ] Activation measure defined\n- [ ] First-week feedback session booked`,
    '06 Metrics Dictionary.md': `# Sample metrics dictionary\n\n${disclaimer}\n\n| Metric | Definition | Guardrail |\n|---|---|---|\n| Search success | Session with a result opened or a follow-up captured | Do not count repeated clicks as separate successes |\n| Time to trusted answer | Time from search submission to a source being opened | Review by question category |\n| Stale-source rate | Share of opened sources past their review date | Report missing review dates separately |\n| Pilot confidence | Participant rating after completing a sample task | Pair the score with a short explanation |\n\nThese definitions are examples for UI exploration, not real product telemetry.`,
    '07 Decision Log.md': `# Sample decision log\n\n${disclaimer}\n\n## Show freshness next to the result\n**Decision:** include source age and owner in the result row.\n\n**Reason:** participants need a quick way to judge whether an answer is current.\n\n## Start with one curated collection\n**Decision:** use a limited source set for the first pilot.\n\n**Reason:** access and ownership can be verified before expanding coverage.\n\n## Keep unresolved questions visible\n**Decision:** provide a follow-up capture action when no trusted result exists.`,
    '08 Risk Register.md': `# Sample risk register\n\n${disclaimer}\n\n| Risk | Likelihood | Response | Owner |\n|---|---|---|---|\n| Sample source access is delayed | Medium | Start with an approved starter collection | Research lead |\n| Old guidance appears current | Medium | Show review date and steward in every result | Content steward |\n| Pilot measures reward shallow clicks | Low | Review opened sources and participant confidence together | Analytics lead |\n| Support handoff is unclear | Medium | Rehearse common access and freshness questions | Launch lead |`,
    '09 Meeting Notes.md': `# Sample weekly review\n\n${disclaimer}\n\n**Date:** ${dateOnly(now, 0)}\n\n## What changed\n- Interview themes have been summarized.\n- The first prototype is in progress.\n- A source-access question remains open.\n\n## Decisions\n- Keep freshness visible from the first release.\n- Prepare a narrower source set as a pilot fallback.\n\n## Actions\n- Confirm the fallback source set.\n- Review onboarding language with a new team member.\n- Return to the launch criteria before approving the cohort.`,
    '10 Workspace Map.md': `# Sample workspace map\n\n${disclaimer}\n\n- **Projects:** three fictional teams with milestones, updates, and linked tasks.\n- **Tasks:** 27 records across completed, in-progress, blocked, pending, and backlog states.\n- **Resources:** 12 reserved invalid-domain URLs linked to the sample projects.\n- **Calendar:** project checkpoints and subscription renewal reminders.\n- **Subscriptions:** six fictional records with varied billing cycles and review flags.\n- **Views:** saved examples for active work, project sources, projects, calendar, and renewals.\n- **Drawings:** two editable sample workflow diagrams.`
  }
  return content[title] ?? `# ${title}\n\n${disclaimer}`
}

function buildNotes(now: Date, projects: Project[], folder: string): Record<string, string> {
  const titles = [
    'README.md',
    '01 Product Brief.md',
    '02 Research Synthesis.md',
    '03 Product Roadmap.md',
    '04 Experience Principles.md',
    '05 Launch Checklist.md',
    '06 Metrics Dictionary.md',
    '07 Decision Log.md',
    '08 Risk Register.md',
    '09 Meeting Notes.md',
    '10 Workspace Map.md'
  ]
  return Object.fromEntries(
    titles.map((title, index) => {
      const id = noteId(title)
      const body = sampleNoteContent(title, now, projects)
      const raw = matter.stringify(`${body}\n`, {
        id,
        title: title.replace(/\.md$/, ''),
        type: 'doc',
        tags: [SAMPLE_TAG, 'fictional'],
        createdAt: timestamp(now, -10 + index),
        updatedAt: timestamp(now)
      })
      return [`workspace/${folder}/${title}`, raw]
    })
  )
}

function noteId(title: string): string {
  return `dev-sample-note-${title
    .replace(/\.md$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')}`
}

function buildDrawing(
  id: string,
  title: string,
  description: string,
  projectId: string,
  labels: string[],
  now: Date
) {
  const document = createEmptyExcalidrawFileDocument()
  document.metadata = {
    id,
    title,
    description,
    projectId,
    tags: [SAMPLE_TAG, 'diagram'],
    updatedAt: timestamp(now)
  }
  const palette = ['#dbeafe', '#dcfce7', '#fef3c7', '#fce7f3']
  document.scene.elements = labels.flatMap((label, index) => {
    const rectangleId = `${id}-box-${index + 1}`
    const textId = `${id}-label-${index + 1}`
    const x = 80 + index * 250
    const y = 110
    return [
      {
        id: rectangleId,
        type: 'rectangle',
        x,
        y,
        width: 210,
        height: 100,
        angle: 0,
        strokeColor: '#475569',
        backgroundColor: palette[index % palette.length],
        fillStyle: 'solid',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 0,
        opacity: 100,
        groupIds: [],
        frameId: null,
        index: `a${index * 2}`,
        roundness: { type: 3 },
        seed: 10_000 + index,
        version: 1,
        versionNonce: 20_000 + index,
        isDeleted: false,
        boundElements: [{ id: textId, type: 'text' }],
        updated: now.getTime(),
        link: null,
        locked: false
      },
      {
        id: textId,
        type: 'text',
        x: x + 14,
        y: y + 34,
        width: 182,
        height: 32,
        angle: 0,
        strokeColor: '#0f172a',
        backgroundColor: 'transparent',
        fillStyle: 'solid',
        strokeWidth: 1,
        strokeStyle: 'solid',
        roughness: 0,
        opacity: 100,
        groupIds: [],
        frameId: null,
        index: `a${index * 2 + 1}`,
        roundness: null,
        seed: 30_000 + index,
        version: 1,
        versionNonce: 40_000 + index,
        isDeleted: false,
        boundElements: null,
        updated: now.getTime(),
        link: null,
        locked: false,
        text: label,
        fontSize: 18,
        fontFamily: 1,
        textAlign: 'center',
        verticalAlign: 'middle',
        containerId: rectangleId,
        originalText: label,
        autoResize: true,
        lineHeight: 1.25,
        baseline: 22
      }
    ]
  })
  return `${JSON.stringify(document, null, 2)}\n`
}

function assertNoCollisions(label: string, proposed: string[], existing: string[]): void {
  const existingSet = new Set(existing)
  const collisions = proposed.filter((id) => existingSet.has(id))
  if (collisions.length)
    throw new Error(`Cannot seed: ${label} already use sample identity ${collisions[0]}`)
}

async function collectPlan(root: string, now: Date): Promise<SeedPlan> {
  const objectStore = new WorkspaceObjectStore(root)
  const projectStore = new ProjectStore(root)
  const taskStore = new TaskStore(root)
  const resourceStore = new ResourceStore(root)
  const subscriptionStore = new SubscriptionsStore(root)
  const calendarStore = new CalendarStore(root)
  const [
    currentProjects,
    currentTasks,
    currentResources,
    currentSubscriptions,
    currentCalendar,
    currentViews
  ] = await Promise.all([
    projectStore.read().then((snapshot) => snapshot.projects),
    taskStore.read(),
    resourceStore.read(),
    subscriptionStore.read().then((snapshot) => snapshot.records),
    calendarStore.read(),
    objectStore.readViews().then((views) => views ?? [])
  ])
  const directories = new Set<string>()
  const files = await objectStore.files((directory) => directories.add(directory))
  const directoryKeys = new Set(
    Array.from(directories, (directory) => directory.toLocaleLowerCase())
  )
  const projectFolders = projectDefinitions.map((definition) => {
    const folder = uniqueName(`Projects/${definition.folderName}`, directoryKeys)
    return folder
  })
  const sampleFolder = uniqueName('Development Samples', directoryKeys)
  const projects = buildProjects(now, projectFolders)
  const projectsBySlug = new Map(
    projectDefinitions.map((definition, index) => [definition.slug, projects[index]])
  )
  const tasks = projects.flatMap((project) => project.tasks ?? [])
  const resources = buildResources(now, projectsBySlug)
  const resourceRelations = buildResourceRelations(now, resources)
  const subscriptions = buildSubscriptions(now)
  const calendarEvents = buildCalendarEvents(now, projects, subscriptions)
  const views = buildViews(
    now,
    projects.map((project) => project.id),
    currentViews
  )
  const objectFiles = buildNotes(now, projects, sampleFolder)
  objectFiles[`workspace/${sampleFolder}/Product Discovery Map.excalidraw`] = buildDrawing(
    'dev-sample-drawing-product-discovery',
    'Product Discovery Map',
    'A fictional flow from user signals to tested evidence.',
    projects[0].id,
    ['User signals', 'Opportunity', 'Prototype', 'Evidence'],
    now
  )
  objectFiles[`workspace/${sampleFolder}/Launch Operations Map.excalidraw`] = buildDrawing(
    'dev-sample-drawing-launch-operations',
    'Launch Operations Map',
    'A fictional operating loop for a limited service launch.',
    projects[1].id,
    ['Prepare', 'Validate', 'Release', 'Learn'],
    now
  )
  const existingObjects = await objectStore.list()
  const taskIds = tasks.map((task) => task.id)
  const resourceIds = resources.map((resource) => resource.id)
  const subscriptionIds = subscriptions.map((subscription) => subscription.id)
  const eventIds = calendarEvents.map((event) => event.id)
  const viewIds = views.map((view) => view.id)
  const newContentIds = [
    ...Object.keys(objectFiles)
      .filter((relative) => relative.endsWith('.md'))
      .map((relative) => {
        const name = path.posix.basename(relative, '.md')
        return noteId(name)
      }),
    'dev-sample-drawing-product-discovery',
    'dev-sample-drawing-launch-operations'
  ]
  assertNoCollisions(
    'project IDs',
    projects.map((project) => project.id),
    currentProjects.map((project) => project.id)
  )
  assertNoCollisions(
    'task IDs',
    taskIds,
    currentTasks.map((task) => task.id)
  )
  assertNoCollisions(
    'resource IDs',
    resourceIds,
    currentResources.resources.map((resource) => resource.id)
  )
  assertNoCollisions(
    'subscription IDs',
    subscriptionIds,
    currentSubscriptions.map((record) => record.id)
  )
  assertNoCollisions(
    'calendar event IDs',
    eventIds,
    currentCalendar.events.map((event) => event.id)
  )
  assertNoCollisions(
    'view IDs',
    viewIds,
    currentViews.map((view) => view.id)
  )
  assertNoCollisions(
    'content IDs',
    newContentIds,
    existingObjects.map((item) => item.id)
  )
  const existingUris = new Set(currentResources.resources.map((resource) => resource.canonicalUri))
  if (resources.some((resource) => existingUris.has(resource.canonicalUri)))
    throw new Error('Cannot seed: a sample resource URL already exists in this vault')
  const existingPaths = new Set(files.map((file) => `workspace/${file}`))
  const pathCollision = Object.keys(objectFiles).find((relative) => existingPaths.has(relative))
  if (pathCollision) throw new Error(`Cannot seed: sample file already exists at ${pathCollision}`)

  const marker = await readOptionalFile(path.join(root, SEED_MARKER))
  if (marker)
    throw new Error('Sample data marker appeared while preparing the seed; run preview again')

  return {
    now,
    sampleFolder,
    currentProjects,
    currentTasks,
    currentResources,
    currentSubscriptions,
    currentCalendar,
    currentViews,
    projects,
    tasks,
    resources,
    resourceRelations,
    subscriptions,
    calendarEvents,
    views,
    objectFiles,
    counts: {
      projects: projects.length,
      tasks: tasks.length,
      projectUpdates: projects.reduce((sum, project) => sum + (project.updates?.length ?? 0), 0),
      projectMeetings: projects.reduce((sum, project) => sum + (project.meetings?.length ?? 0), 0),
      notes: Object.keys(objectFiles).filter((relative) => relative.endsWith('.md')).length,
      drawings: Object.keys(objectFiles).filter((relative) => relative.endsWith('.excalidraw'))
        .length,
      resources: resources.length,
      resourceRelations: resourceRelations.length,
      subscriptions: subscriptions.length,
      calendarEvents: calendarEvents.length,
      views: views.length
    }
  }
}

async function applyPlan(root: string, plan: SeedPlan): Promise<void> {
  await new ProjectStore(root).writeAll([...plan.currentProjects, ...plan.projects])
  await new TaskStore(root).writeAll([...plan.currentTasks, ...plan.tasks])
  await new ResourceStore(root).write({
    resources: [...plan.currentResources.resources, ...plan.resources],
    relations: [...plan.currentResources.relations, ...plan.resourceRelations],
    locators: plan.currentResources.locators
  })
  await new SubscriptionsStore(root).write([...plan.currentSubscriptions, ...plan.subscriptions])
  await new CalendarStore(root).write({
    ...plan.currentCalendar,
    events: [...plan.currentCalendar.events, ...plan.calendarEvents]
  })
  await new WorkspaceObjectStore(root).writeViews([...plan.currentViews, ...plan.views])
  const marker = {
    version: 1,
    kind: 'xingular-workspace-development-sample-data',
    seededAt: timestamp(plan.now),
    source: 'npm run dev:seed -- --apply',
    counts: plan.counts,
    sampleFolder: plan.sampleFolder
  }
  await commitObjectFiles(root, {
    ...plan.objectFiles,
    [SEED_MARKER]: `${JSON.stringify(marker, null, 2)}\n`
  })
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write('Usage: npm run dev:seed -- [--preview|--apply]\n')
    return
  }
  if (args.some((arg) => arg !== '--preview' && arg !== '--apply'))
    throw new Error('Unknown option. Use --preview or --apply.')
  if (args.includes('--preview') && args.includes('--apply'))
    throw new Error('Choose either --preview or --apply.')

  const mode = args.includes('--apply') ? 'apply' : 'preview'
  const root = defaultDevelopmentVaultPath()
  try {
    await fs.access(root)
  } catch {
    throw new Error(`Development vault not found at ${root}. Launch npm run dev once to create it.`)
  }
  if (!isObjectWorkspace(root))
    throw new Error(`Refusing to seed a non-format-2 development vault: ${root}`)
  const existingMarker = await readOptionalFile(path.join(root, SEED_MARKER))
  if (existingMarker) {
    const parsed = JSON.parse(existingMarker) as {
      kind?: string
      seededAt?: string
      appliedAt?: string
      counts?: Record<string, number>
    }
    if (parsed.kind !== 'xingular-workspace-development-sample-data')
      throw new Error(`Unrecognized development sample marker at ${path.join(root, SEED_MARKER)}`)
    process.stdout.write(
      `${JSON.stringify({ mode, status: 'already-seeded', vault: root, seededAt: parsed.seededAt ?? parsed.appliedAt, counts: parsed.counts }, null, 2)}\n`
    )
    return
  }

  const now = new Date()
  if (mode === 'preview') {
    const plan = await collectPlan(root, now)
    process.stdout.write(
      `${JSON.stringify({ mode, status: 'ready', vault: root, counts: plan.counts, fictionalLinksUseReservedInvalidDomain: true }, null, 2)}\n`
    )
    return
  }

  let counts: Record<string, number> = {}
  await withObjectOperation(root, async () => {
    const marker = await readOptionalFile(path.join(root, SEED_MARKER))
    if (marker)
      throw new Error('Development vault was seeded by another process; run preview to inspect it')
    const plan = await collectPlan(root, now)
    counts = plan.counts
    await applyPlan(root, plan)
  })
  process.stdout.write(
    `${JSON.stringify({ mode, status: 'seeded', vault: root, counts }, null, 2)}\n`
  )
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`Development vault seed failed: ${message}\n`)
  process.exitCode = 1
})
