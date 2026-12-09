import { beforeEach, describe, expect, it, vi } from 'vitest'

const storage = new Map<string, string>()

beforeEach(() => {
  vi.resetModules()
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value)
  })
})

describe('workspace navigation tabs', () => {
  it('replaces the active destination and keeps each tab independent', async () => {
    const { useNavigation } = await import('../src/renderer/src/app/navigation')
    const first = useNavigation.getState().activeTabId
    useNavigation.getState().openProject('project', 'pulse')
    useNavigation.getState().addTab()
    const second = useNavigation.getState().activeTabId
    expect(useNavigation.getState().page).toBe('projects')
    useNavigation.getState().openTaskView('view')
    expect(useNavigation.getState().tabs).toHaveLength(2)
    useNavigation.getState().selectTab(first)
    expect(useNavigation.getState()).toMatchObject({
      page: 'projects',
      projectId: 'project',
      projectView: 'pulse'
    })
    useNavigation.getState().selectTab(second)
    expect(useNavigation.getState()).toMatchObject({ page: 'tasks', taskViewId: 'view' })
    useNavigation.getState().closeTab(second)
    expect(useNavigation.getState().activeTabId).toBe(first)
    useNavigation.getState().closeTab(first)
    expect(useNavigation.getState()).toMatchObject({ page: 'projects', projectId: null })
    expect(useNavigation.getState().tabs).toHaveLength(1)
  })

  it('restores validated durable state but not transient dialogs', async () => {
    const firstModule = await import('../src/renderer/src/app/navigation')
    firstModule.useNavigation
      .getState()
      .selectFile({ kind: 'file', folderId: 'f', relPath: 'a.md' })
    firstModule.useNavigation.getState().addTab()
    firstModule.useNavigation.getState().openTaskView('saved')
    firstModule.useNavigation.getState().openTask('draft', { draft: true })
    const active = firstModule.useNavigation.getState().activeTabId
    vi.resetModules()
    const { useNavigation } = await import('../src/renderer/src/app/navigation')
    expect(useNavigation.getState()).toMatchObject({
      activeTabId: active,
      page: 'tasks',
      taskViewId: 'saved',
      taskId: null
    })
    expect(useNavigation.getState().tabs[0].fileSelection).toEqual({
      kind: 'file',
      folderId: 'f',
      relPath: 'a.md'
    })
  })

  it('restores independent calendar state with each tab', async () => {
    const { useNavigation } = await import('../src/renderer/src/app/navigation')
    const first = useNavigation.getState().activeTabId
    useNavigation.getState().goTo('tasks')
    const calendar = {
      kind: 'calendar' as const,
      calendarMode: 'week' as const,
      selectedDate: '2026-07-01',
      filters: {},
      groupBy: 'none' as const,
      sortState: null
    }
    useNavigation.getState().setTaskPageState(calendar)
    useNavigation.getState().addTab()
    useNavigation.getState().goTo('tasks')
    useNavigation.getState().setTaskPageState({ ...calendar, calendarMode: 'month' })
    vi.resetModules()
    const restored = await import('../src/renderer/src/app/navigation')
    expect(restored.useNavigation.getState().taskPageState?.calendarMode).toBe('month')
    restored.useNavigation.getState().selectTab(first)
    expect(restored.useNavigation.getState().taskPageState).toEqual(calendar)
  })

  it('waits for note flush and stays put when it fails', async () => {
    const { useNavigation, setNavigationFlush } = await import('../src/renderer/src/app/navigation')
    let finish!: () => void
    setNavigationFlush(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    useNavigation.getState().goTo('tasks')
    expect(useNavigation.getState().page).toBe('projects')
    finish()
    await Promise.resolve()
    expect(useNavigation.getState().page).toBe('tasks')
    setNavigationFlush(() => Promise.reject(new Error('conflict')))
    useNavigation.getState().goTo('resources')
    await Promise.resolve()
    await Promise.resolve()
    expect(useNavigation.getState().page).toBe('tasks')
    setNavigationFlush(null)
  })

  it('falls back safely for malformed or unsupported saved data', async () => {
    storage.set(
      'workspace.navigation.tabs',
      JSON.stringify({ version: 99, tabs: [], activeTabId: 'x' })
    )
    const { useNavigation } = await import('../src/renderer/src/app/navigation')
    expect(useNavigation.getState()).toMatchObject({ page: 'projects', projectId: null })
    expect(useNavigation.getState().tabs).toHaveLength(1)
  })

  it('updates moved files in inactive tabs without navigating the active tab', async () => {
    const { useNavigation } = await import('../src/renderer/src/app/navigation')
    useNavigation.getState().selectFile({ kind: 'file', folderId: 'f', relPath: 'dir/note.md' })
    const first = useNavigation.getState().activeTabId
    useNavigation.getState().addTab()
    useNavigation.getState().moveFileSelections({ folderId: 'f', relPath: 'dir' }, 'g', 'renamed')
    expect(useNavigation.getState().page).toBe('projects')
    useNavigation.getState().selectTab(first)
    expect(useNavigation.getState().fileSelection).toEqual({
      kind: 'file',
      folderId: 'g',
      relPath: 'renamed/note.md'
    })
  })
})
