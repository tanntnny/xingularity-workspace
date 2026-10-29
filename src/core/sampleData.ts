import type { WorkspaceCore } from './index'

const SEEDED_KEY = 'sampleDataSeeded'

export interface SampleDataResult {
  projects: number
  tasks: number
  resources: number
  views: number
}

function day(base: Date, offset: number): string {
  const date = new Date(base)
  date.setDate(date.getDate() + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

type Id = { id: string }

/**
 * Fictional projects, tasks and resources for development, with dates relative to today so the
 * calendar, board and overdue states always have something to show. Goes through the same
 * operations as real use.
 */
export function seedSampleData(core: WorkspaceCore): SampleDataResult {
  const run = <T = Id>(operation: string, input: unknown): T =>
    core.execute(operation, input, 'system').result as T
  const today = core.ctx.now()
  const result: SampleDataResult = { projects: 0, tasks: 0, resources: 0, views: 0 }

  const website = run('project.create', {
    name: 'Website relaunch',
    description:
      'Ship the new marketing site before the spring conference. Owns copy, design, analytics and launch.',
    tags: ['marketing', 'q2'],
    startDate: day(today, -21),
    endDate: day(today, 35)
  })
  const hiring = run('project.create', {
    name: 'Hiring 2027',
    description: 'Open two engineering roles and one designer role.',
    tags: ['people'],
    startDate: day(today, -7),
    endDate: day(today, 90)
  })
  const research = run('project.create', {
    name: 'Customer research',
    description: 'Interview ten customers and summarize themes for the roadmap.',
    tags: ['research'],
    startDate: day(today, -40),
    endDate: day(today, 14)
  })
  const archived = run('project.create', {
    name: 'Office move',
    description: 'Finished last quarter.',
    startDate: day(today, -120),
    endDate: day(today, -60)
  })
  run('project.archive', { projectId: archived.id })
  result.projects = 4

  const design = run('milestone.create', {
    projectId: website.id,
    title: 'Design freeze',
    endDate: day(today, 7)
  })
  const launch = run('milestone.create', {
    projectId: website.id,
    title: 'Launch',
    endDate: day(today, 35)
  })
  const shortlist = run('milestone.create', {
    projectId: hiring.id,
    title: 'Shortlist ready',
    endDate: day(today, 30)
  })
  const interviews = run('milestone.create', {
    projectId: research.id,
    title: 'Interviews done',
    endDate: day(today, 10)
  })

  run('update.create', {
    projectId: website.id,
    status: 'on-track',
    markdown: 'Homepage copy is drafted and the design review is booked for next week.'
  })
  run('update.create', {
    projectId: research.id,
    status: 'at-risk',
    markdown: 'Only six of ten interviews are scheduled. We need more volunteers.'
  })
  run('update.create', {
    projectId: hiring.id,
    status: 'on-track',
    markdown: 'Role descriptions approved. Posting goes live Monday.'
  })

  const tasks: Array<Record<string, unknown>> = [
    {
      title: 'Draft homepage copy',
      projectId: website.id,
      milestoneId: design.id,
      status: 'in-progress',
      priority: 'high',
      date: day(today, 1),
      tags: ['copy'],
      estimateMinutes: 120
    },
    {
      title: 'Review brand palette',
      projectId: website.id,
      milestoneId: design.id,
      status: 'pending',
      priority: 'medium',
      date: day(today, 2),
      tags: ['design']
    },
    {
      title: 'Choose analytics provider',
      projectId: website.id,
      status: 'backlog',
      priority: 'low',
      tags: ['analytics']
    },
    {
      title: 'Write launch announcement',
      projectId: website.id,
      milestoneId: launch.id,
      status: 'pending',
      priority: 'medium',
      date: day(today, 28)
    },
    {
      title: 'Fix broken links report',
      projectId: website.id,
      status: 'blocked',
      priority: 'high',
      date: day(today, -2),
      tags: ['seo']
    },
    {
      title: 'Kickoff meeting',
      projectId: website.id,
      status: 'completed',
      priority: 'medium',
      date: day(today, -20),
      taskType: 'meeting'
    },
    {
      title: 'Collect customer logos',
      projectId: website.id,
      milestoneId: design.id,
      status: 'completed',
      priority: 'low',
      date: day(today, -5)
    },
    {
      title: 'Accessibility audit',
      projectId: website.id,
      milestoneId: launch.id,
      status: 'pending',
      priority: 'high',
      date: day(today, 14),
      endDate: day(today, 18),
      taskType: 'review'
    },
    {
      title: 'Publish job posts',
      projectId: hiring.id,
      status: 'in-progress',
      priority: 'high',
      date: day(today, 0),
      tags: ['recruiting']
    },
    {
      title: 'Screen first applicants',
      projectId: hiring.id,
      milestoneId: shortlist.id,
      status: 'pending',
      priority: 'medium',
      date: day(today, 9),
      endDate: day(today, 14)
    },
    {
      title: 'Prepare interview scorecard',
      projectId: hiring.id,
      status: 'backlog',
      priority: 'medium'
    },
    {
      title: 'Schedule panel interviews',
      projectId: hiring.id,
      milestoneId: shortlist.id,
      status: 'pending',
      priority: 'low',
      date: day(today, 16),
      taskType: 'meeting'
    },
    {
      title: 'Book remaining interviews',
      projectId: research.id,
      milestoneId: interviews.id,
      status: 'in-progress',
      priority: 'high',
      date: day(today, -1),
      tags: ['outreach']
    },
    {
      title: 'Synthesize interview notes',
      projectId: research.id,
      status: 'pending',
      priority: 'medium',
      date: day(today, 12)
    },
    {
      title: 'Share findings deck',
      projectId: research.id,
      status: 'backlog',
      priority: 'low',
      date: day(today, 20),
      taskType: 'review'
    },
    {
      title: 'Renew domain',
      status: 'pending',
      priority: 'high',
      date: day(today, 3),
      taskType: 'errand'
    },
    { title: 'Plan team offsite', status: 'backlog', priority: 'low', taskType: 'personal' },
    {
      title: 'Update expense report',
      status: 'pending',
      priority: 'medium',
      date: day(today, 0),
      taskType: 'errand'
    },
    {
      title: 'Read the quarterly metrics',
      status: 'canceled',
      priority: 'low',
      date: day(today, -3)
    }
  ]
  for (const task of tasks) run('task.create', task)
  run('task.create', {
    title: 'Weekly team sync',
    projectId: website.id,
    status: 'pending',
    priority: 'medium',
    taskType: 'meeting',
    date: day(today, 0),
    time: '10:00',
    endTime: '10:30',
    recurrence: { rrule: 'FREQ=WEEKLY', horizon: 6 },
    reminders: [{ type: 'minutes', value: 10, enabled: true }]
  })
  result.tasks = core.store.listTasks().length

  const resources: Array<{
    canonicalUri: string
    title: string
    projectIds: string[]
    labels?: Array<{ key: string; value: string }>
  }> = [
    {
      canonicalUri: 'https://example.com/website/brief',
      title: 'Creative brief',
      projectIds: [website.id],
      labels: [{ key: 'kind', value: 'doc' }]
    },
    {
      canonicalUri: 'https://example.com/website/figma',
      title: 'Design file',
      projectIds: [website.id],
      labels: [{ key: 'kind', value: 'design' }]
    },
    {
      canonicalUri: 'https://example.com/hiring/rubric',
      title: 'Interview rubric',
      projectIds: [hiring.id]
    },
    {
      canonicalUri: 'https://example.com/research/interviews',
      title: 'Interview recordings',
      projectIds: [research.id]
    },
    {
      canonicalUri: 'https://example.com/brand/guidelines',
      title: 'Brand guidelines',
      projectIds: [website.id, hiring.id]
    },
    {
      canonicalUri: 'https://example.com/reference/style',
      title: 'Writing style guide',
      projectIds: []
    }
  ]
  for (const resource of resources) run('resource.create', resource)
  result.resources = resources.length

  run('view.create', {
    name: 'In progress',
    kind: 'board',
    config: {
      filters: { statuses: ['in-progress', 'blocked', 'pending'] },
      groupBy: 'none',
      sortState: null
    }
  })
  run('view.create', {
    name: 'This month',
    kind: 'calendar',
    config: { filters: {}, groupBy: 'none', sortState: null, calendarMode: 'month' }
  })
  run('view.create', {
    name: 'High priority',
    kind: 'table',
    config: { filters: { priorities: ['high'] }, groupBy: 'project', sortState: null }
  })
  result.views = 3

  core.store.setMeta(SEEDED_KEY, today.toISOString())
  return result
}

export function hasSampleData(core: WorkspaceCore): boolean {
  return core.store.getMeta(SEEDED_KEY) !== undefined
}

/** Seeds only a store that is empty and was never seeded, so real work is never mixed in. */
export function seedSampleDataIfEmpty(core: WorkspaceCore): SampleDataResult | null {
  const { store } = core
  const empty =
    store.listProjects().length === 0 &&
    store.listTasks().length === 0 &&
    store.listResources().length === 0
  return empty && !hasSampleData(core) ? seedSampleData(core) : null
}
