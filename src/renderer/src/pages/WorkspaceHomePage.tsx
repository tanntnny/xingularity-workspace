import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent
} from '@xingular/ui'
import {
  WorkspaceObjectBrowser,
  type ObjectBrowserItem
} from '@xingular/ui/workspace/object-browser'
import {
  WorkspaceHeaderSecondaryActions,
  WorkspaceHeaderSecondaryActionsRight,
  WorkspaceIconButton
} from '@xingular/ui/ui/document-workspace'
import {
  FileText,
  Folder,
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  Table,
  MoreHorizontal
} from '@xingular/ui/ui/icons'
import { MarkdownFileIcon, ExcalidrawFileIcon, SheetFileIcon } from '@xingular/ui/ui/icons'
import {
  readBrowserStrings,
  readBrowserView,
  workspaceBrowserItems,
  type WorkspaceBrowserNode
} from '../lib/workspaceBrowser'
import type { ProjectIconStyle, RendererVaultApi, VaultInfo } from '../../../shared/types'
import type { WorkspaceMigrationReport, WorkspaceObject } from '../../../shared/workspaceObjects'
import { SheetEditor } from '../components/SheetEditor'
import { WorkspaceBrowserToolbar } from '../components/WorkspaceBrowserToolbar'
import { ProjectIconPicker } from '../components/ProjectIconPicker'
import { normalizeProjectIcon } from '../../../shared/projectIcons'
import { ProjectFolderIcon } from '@xingular/ui/ui/project-icon'
import { ActionMenuItems, type ActionMenuGroup } from '@xingular/ui/ui/action-menu'

type WorkspaceCreateKind = 'doc' | 'sheet' | 'drawing' | 'folder' | 'project' | 'template'

interface WorkspaceHomePageProps {
  onAskObjects?: (paths: string[]) => void
  createActionHost?: HTMLElement | null
  api: RendererVaultApi
  vault: VaultInfo
  tabId: string
  folderPath: string | null
  onBrowseFolder: (path: string | null) => void
  onOpenFolder: (path: string, options?: { openInNewTab?: boolean }) => void
  onOpenSheetInNewTab: (path: string) => void
  onOpenDoc: (path: string, options?: { openInNewTab?: boolean }) => void
  onOpenDrawing: (path: string, options?: { openInNewTab?: boolean }) => void
  onOpenProject: (id: string) => void
  onOpenStickyNotes: () => void
  onSwitchVault: (path: string) => Promise<void>
  onSaved: () => Promise<void>
}

export function WorkspaceHomePage({
  api,
  vault,
  tabId,
  folderPath,
  onBrowseFolder,
  onOpenFolder,
  onOpenSheetInNewTab,
  onOpenDoc,
  onOpenDrawing,
  onOpenProject,
  onOpenStickyNotes,
  onSwitchVault,
  onSaved,
  onAskObjects,
  createActionHost
}: WorkspaceHomePageProps): ReactElement {
  const objects = api.objects!
  const sessionKey = `beacon:workspace-browser:${vault.rootPath}:${tabId}`
  const [sheetPath, setSheetPath] = useState<string | null>(() =>
    sessionStorage.getItem(`${sessionKey}:sheet`)
  )
  const folder = folderPath ?? ''
  const setFolder = (path: string): void => onBrowseFolder(path || null)
  const [view, setView] = useState(() =>
    readBrowserView(localStorage.getItem(`beacon:workspace-view:${vault.rootPath}`))
  )
  const [query, setQuery] = useState(() => sessionStorage.getItem(`${sessionKey}:query`) ?? '')
  const [expanded, setExpanded] = useState(() =>
    readBrowserStrings(sessionStorage.getItem(`${sessionKey}:expanded`))
  )
  const [items, setItems] = useState<WorkspaceObject[]>([])
  const [loading, setLoading] = useState(true)
  const [assistantSelected, setAssistantSelected] = useState(() =>
    readBrowserStrings(sessionStorage.getItem(`${sessionKey}:selection`))
  )
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [selectedProjectIcon, setSelectedProjectIcon] = useState<ProjectIconStyle | null>(null)
  const [createKind, setCreateKind] = useState<WorkspaceCreateKind | null>(null)
  const [busy, setBusy] = useState(false)
  const [migration, setMigration] = useState<WorkspaceMigrationReport | null>(null)
  const [destination, setDestination] = useState('')
  const [templates, setTemplates] = useState<Array<{ id: string; name: string }>>([])
  const [templateId, setTemplateId] = useState('')
  const [operation, setOperation] = useState<{
    kind: 'move' | 'delete'
    item: WorkspaceObject
    items?: WorkspaceObject[]
  } | null>(null)
  const [newPath, setNewPath] = useState('')
  const [stars, setStars] = useState<string[]>(() =>
    readBrowserStrings(localStorage.getItem(`beacon:workspace-stars:${vault.rootPath}`) ?? '[]')
  )
  const [recent, setRecent] = useState<string[]>(() =>
    readBrowserStrings(localStorage.getItem(`beacon:workspace-recent:${vault.rootPath}`) ?? '[]')
  )
  const refresh = useCallback(async (): Promise<void> => {
    try {
      setItems(await objects.list())
      setTemplates(await objects.listTemplates())
      setError('')
    } catch (error) {
      setError(String(error))
    } finally {
      setLoading(false)
    }
  }, [objects])
  useEffect(() => {
    void refresh()
    return api.files.onTreeChanged(() => {
      void refresh()
    })
  }, [api, refresh])
  useEffect(() => {
    if (sheetPath) sessionStorage.setItem(`${sessionKey}:sheet`, sheetPath)
    else sessionStorage.removeItem(`${sessionKey}:sheet`)
  }, [sessionKey, sheetPath])
  useEffect(() => {
    sessionStorage.removeItem(`${sessionKey}:filter`)
    sessionStorage.setItem(`${sessionKey}:query`, query)
    sessionStorage.setItem(`${sessionKey}:expanded`, JSON.stringify(expanded))
    sessionStorage.setItem(`${sessionKey}:selection`, JSON.stringify(assistantSelected))
  }, [sessionKey, query, expanded, assistantSelected])
  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await action()
      await refresh()
      await onSaved()
    } catch (error) {
      setError(String(error))
    } finally {
      setBusy(false)
    }
  }
  const visible = useMemo(
    () => workspaceBrowserItems(items, { folder, query, filter: 'all', stars, recent, view }),
    [folder, items, query, recent, stars, view]
  )
  const attachable = items.filter(
    (item) =>
      assistantSelected.includes(item.path) && ['doc', 'sheet', 'drawing'].includes(item.kind)
  )
  const open = (item: WorkspaceObject, options?: { openInNewTab?: boolean }): void => {
    const nextRecent = [item.id, ...recent.filter((id) => id !== item.id)].slice(0, 50)
    setRecent(nextRecent)
    localStorage.setItem(`beacon:workspace-recent:${vault.rootPath}`, JSON.stringify(nextRecent))
    if (item.kind === 'folder' || item.kind === 'project') {
      if (options?.openInNewTab) {
        onOpenFolder(item.path, options)
        return
      }
      setFolder(item.path)
      setQuery('')
    } else if (item.kind === 'sheet') {
      if (options?.openInNewTab) onOpenSheetInNewTab(item.path)
      else setSheetPath(item.path)
    } else if (item.kind === 'drawing') {
      if (item.role === 'sticky-notes') onOpenStickyNotes()
      else onOpenDrawing(item.path, options)
    } else onOpenDoc(item.path, options)
  }
  const browserItem = (item: WorkspaceBrowserNode): ObjectBrowserItem => ({
    ...item,
    id: item.path,
    container: item.kind === 'folder' || item.kind === 'project',
    protected: item.role === 'project' && item.kind === 'doc',
    detail:
      item.kind === 'folder' || item.kind === 'project'
        ? `${items.filter((child) => child.path.split('/').slice(0, -1).join('/') === item.path).length} items`
        : item.kind === 'doc'
          ? 'Doc'
          : item.kind === 'sheet'
            ? 'Sheet'
            : 'Drawing',
    starred: stars.includes(item.id),
    icon:
      item.kind === 'sheet' ? (
        <SheetFileIcon />
      ) : item.kind === 'drawing' ? (
        <ExcalidrawFileIcon />
      ) : item.kind === 'project' ? (
        <ProjectFolderIcon
          value={item.projectIcon}
          seed={item.projectId ?? item.id}
          size={view === 'cards' ? 48 : 18}
        />
      ) : item.kind === 'folder' ? (
        <Folder />
      ) : (
        <MarkdownFileIcon />
      ),
    children: item.children?.map(browserItem)
  })
  const requestDelete = (entries: ObjectBrowserItem[]): void => {
    const selected = items.filter(
      (item) => item.kind !== 'project' && entries.some((entry) => entry.path === item.path)
    )
    if (selected.length) setOperation({ kind: 'delete', item: selected[0], items: selected })
  }
  const managementActions = (item: ObjectBrowserItem): ActionMenuGroup[] => {
    const object = items.find((candidate) => candidate.path === item.path)
    if (!object) return []
    return [
      {
        id: 'manage',
        items: [
          {
            id: 'rename',
            label: 'Rename or move',
            disabled: item.protected,
            onSelect: () => {
              setOperation({ kind: 'move', item: object })
              setNewPath(object.path)
            }
          },
          ...(object.kind === 'project'
            ? [
                {
                  id: 'template',
                  label: 'Save empty project template',
                  onSelect: () => {
                    void run(async () => {
                      await objects.saveTemplate(object.projectId!, `${object.name} template`)
                    })
                  }
                }
              ]
            : []),
          {
            id: 'delete',
            label: object.kind === 'project' ? 'Remove Project designation' : 'Move to trash',
            disabled: item.protected,
            destructive: true,
            onSelect: () => setOperation({ kind: 'delete', item: object })
          }
        ]
      }
    ]
  }
  const target = (extension: string): string =>
    `${folder ? `${folder}/` : ''}${name.trim() || 'Untitled'}${extension}`
  const currentProjectId = items.find(
    (item) => item.kind === 'project' && item.path === folder
  )?.projectId
  const beginCreate = (kind: WorkspaceCreateKind): void => {
    setName('')
    setSelectedProjectIcon(null)
    if (kind === 'template') setTemplateId(templates[0]?.id ?? '')
    setCreateKind(kind)
  }
  const creationActions: ActionMenuGroup[] = [
    {
      id: 'create',
      items: [
        {
          id: 'doc',
          label: 'Create Doc',
          icon: <FileText size={16} />,
          onSelect: () => beginCreate('doc')
        },
        {
          id: 'sheet',
          label: 'Create Sheet',
          icon: <Table size={16} />,
          disabled: !vault.workspaceFormat,
          onSelect: () => beginCreate('sheet')
        },
        {
          id: 'drawing',
          label: 'Create Drawing',
          icon: <Pencil size={16} />,
          onSelect: () => beginCreate('drawing')
        },
        {
          id: 'folder',
          label: 'Create folder',
          icon: <FolderPlus size={16} />,
          onSelect: () => beginCreate('folder')
        },
        {
          id: 'project',
          label: 'Create Project folder',
          icon: <Folder size={16} />,
          disabled: !vault.workspaceFormat,
          onSelect: () => beginCreate('project')
        },
        ...(vault.workspaceFormat && templates.length
          ? [
              {
                id: 'template',
                label: 'Create project from template',
                icon: <FolderPlus size={16} />,
                onSelect: () => beginCreate('template')
              }
            ]
          : [])
      ]
    }
  ]
  const createSelectedObject = (): void => {
    if (!createKind) return
    const kind = createKind
    const projectIcon = normalizeProjectIcon(selectedProjectIcon, name.trim() || 'Untitled Project')
    void run(async () => {
      if (kind === 'doc') {
        onOpenDoc(await api.files.createNoteAtPath(target('.md')))
      } else if (kind === 'sheet') {
        const relative = target('.sheet.json')
        await objects.createSheet(relative, name.trim() || 'Untitled Sheet')
        setSheetPath(relative)
      } else if (kind === 'drawing') {
        onOpenDrawing(await api.files.createExcalidrawFileAtPath(target('.excalidraw')))
      } else if (kind === 'folder') {
        await api.files.createFolder(target(''))
      } else if (kind === 'project') {
        const projectPath = target('')
        const project = await api.projects.create({
          name: name.trim() || 'Untitled Project',
          folderPath: projectPath,
          icon: projectIcon
        })
        setFolder(project.folderPath ?? projectPath)
      } else {
        const result = await objects.createFromTemplate(
          templateId,
          name.trim(),
          folder || 'Projects',
          projectIcon
        )
        setFolder(result.folderPath)
      }
      setName('')
      setCreateKind(null)
    })
  }

  const createAction = createActionHost
    ? createPortal(
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <WorkspaceIconButton
                label="Create"
                aria-label="Create Workspace object"
                title="Create Workspace object"
                variant="accent"
                disabled={busy}
                icon={<Plus size={18} aria-hidden="true" />}
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <ActionMenuItems variant="dropdown" groups={creationActions} />
            </DropdownMenuContent>
          </DropdownMenu>
          {!sheetPath && currentProjectId ? (
            <WorkspaceIconButton
              aria-label="Open project"
              title="Open project"
              onClick={() => onOpenProject(currentProjectId)}
              icon={<Folder size={16} />}
            />
          ) : null}
        </>,
        createActionHost
      )
    : null
  const createDialog = (
    <Dialog
      open={createKind !== null}
      onOpenChange={(open) => {
        if (!open && !busy) setCreateKind(null)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {createKind === 'template'
              ? 'Create project from template'
              : createKind === 'doc'
                ? 'Create Doc'
                : createKind === 'sheet'
                  ? 'Create Sheet'
                  : createKind === 'drawing'
                    ? 'Create Drawing'
                    : createKind === 'folder'
                      ? 'Create folder'
                      : 'Create Project folder'}
          </DialogTitle>
          <DialogDescription>
            {createKind === 'template'
              ? 'Choose a template and a name for the project.'
              : `This will be created in ${folder || 'Workspace'}.`}
          </DialogDescription>
        </DialogHeader>
        {createKind === 'template' ? (
          <Select value={templateId} onValueChange={setTemplateId}>
            <SelectTrigger aria-label="Project template">
              <SelectValue placeholder="Project template" />
            </SelectTrigger>
            <SelectContent>
              {templates.map((template) => (
                <SelectItem key={template.id} value={template.id}>
                  {template.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {createKind === 'project' || createKind === 'template' ? (
          <div className="flex items-center gap-3">
            <ProjectIconPicker
              icon={normalizeProjectIcon(selectedProjectIcon, name.trim() || 'Untitled Project')}
              onChange={setSelectedProjectIcon}
              popoverAboveDialog
            />
            <span className="text-sm text-muted-foreground">Project folder icon</span>
          </div>
        ) : null}
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-label="New Workspace object name"
          placeholder={createKind === 'sheet' ? 'Untitled Sheet' : 'Untitled'}
        />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setCreateKind(null)}>
            Cancel
          </Button>
          <Button
            disabled={busy || (createKind === 'template' && (!templateId || !name.trim()))}
            onClick={createSelectedObject}
          >
            {busy ? 'Creating…' : createKind === 'template' ? 'Create project' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  if (sheetPath)
    return (
      <>
        {createAction}
        <SheetEditor
          key={`${vault.rootPath}:${sheetPath}`}
          api={objects}
          vaultRoot={vault.rootPath}
          path={sheetPath}
          onBack={() => {
            setSheetPath(null)
            void refresh()
          }}
          onSaved={onSaved}
        />
        {createDialog}
      </>
    )

  return (
    <section
      className="flex h-full min-h-0 flex-col gap-3"
      aria-label="Workspace"
      aria-busy={loading || busy}
    >
      {createAction}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {!vault.workspaceFormat ? (
        <div className="flex flex-col gap-3 rounded-md border bg-background px-4 py-3">
          <h2 className="font-medium">Move this vault to Workspace objects</h2>
          <p className="text-sm text-muted-foreground">
            Create a separate vault with Docs, Sheets, Drawings, and Project folders. Your current
            vault stays available. CLI and MCP bindings stay on their current vault until you
            explicitly rebind them.
          </p>
          <div className="flex flex-wrap gap-2">
            <Input
              value={destination}
              onChange={(event) => {
                setDestination(event.target.value)
                setMigration(null)
              }}
              placeholder="New vault directory"
              aria-label="Migration destination"
              className="flex-1"
            />
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                void api.desktop
                  .chooseDirectory('Choose an empty directory for the migrated Workspace')
                  .then((path) => {
                    if (path) {
                      setDestination(path)
                      setMigration(null)
                    }
                  })
              }
            >
              Choose directory
            </Button>
            <Button
              disabled={busy || !destination.trim()}
              onClick={() =>
                void run(async () => setMigration(await objects.previewMigration(destination)))
              }
            >
              Preview migration
            </Button>
          </div>
          {migration ? (
            <div className="flex flex-col gap-2">
              <p role="status" className="text-sm">
                {migration.status === 'ready'
                  ? 'Migration validated. The new vault is ready.'
                  : migration.status === 'failed'
                    ? 'Migration needs attention.'
                    : `${migration.counts.files ?? 0} source files inventoried.`}
              </p>
              {migration.errors.map((message, index) => (
                <p role="alert" key={`error-${index}`} className="text-sm text-destructive">
                  {message}
                </p>
              ))}
              {migration.warnings.map((message, index) => (
                <p key={`warning-${index}`} className="text-sm text-muted-foreground">
                  {message}
                </p>
              ))}
              <div className="flex gap-2">
                {migration.status !== 'ready' ? (
                  <Button
                    disabled={busy || migration.errors.length > 0}
                    onClick={() =>
                      void run(async () =>
                        setMigration(
                          await objects.migrateCopy(
                            migration.destination,
                            migration.sourceFingerprint
                          )
                        )
                      )
                    }
                  >
                    {busy ? 'Migrating…' : 'Create migrated vault'}
                  </Button>
                ) : (
                  <Button
                    disabled={busy}
                    onClick={() => void run(() => onSwitchVault(migration.destination))}
                  >
                    Switch to migrated vault
                  </Button>
                )}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      <WorkspaceHeaderSecondaryActions>
        <WorkspaceBrowserToolbar
          query={query}
          onQueryChange={(nextQuery) => {
            setQuery(nextQuery)
            if (nextQuery.trim())
              setExpanded(
                items
                  .filter((item) => item.kind === 'folder' || item.kind === 'project')
                  .map((item) => item.path)
              )
          }}
          view={view}
          onViewChange={(nextView) => {
            setView(nextView)
            localStorage.setItem(`beacon:workspace-view:${vault.rootPath}`, nextView)
          }}
        />
      </WorkspaceHeaderSecondaryActions>
      {!sheetPath ? (
        <WorkspaceHeaderSecondaryActionsRight>
          <WorkspaceIconButton
            aria-label="Refresh Workspace"
            title="Refresh Workspace"
            disabled={busy}
            onClick={() => void refresh()}
            icon={<RefreshCw size={16} />}
          />
        </WorkspaceHeaderSecondaryActionsRight>
      ) : null}
      {onAskObjects && attachable.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => onAskObjects(attachable.slice(0, 20).map((item) => item.path))}
          >
            Ask about {Math.min(attachable.length, 20)} objects
          </Button>
          <span className="text-xs text-muted-foreground">
            {items
              .filter((item) => assistantSelected.includes(item.path))
              .map((item) => item.name)
              .join(', ')}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setAssistantSelected([])}>
            Clear selection
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <p role="status" className="py-8 text-center text-sm text-muted-foreground">
            Loading Workspace…
          </p>
        ) : null}
        <WorkspaceObjectBrowser
          view={view}
          expandedIds={expanded}
          onExpandedChange={setExpanded}
          selectedIds={assistantSelected}
          onSelectionChange={setAssistantSelected}
          items={visible.map(browserItem)}
          onRename={(item) => {
            const object = items.find((entry) => entry.path === item.path)
            if (object) {
              setOperation({ kind: 'move', item: object })
              setNewPath(object.path)
            }
          }}
          onDelete={requestDelete}
          onMove={(entries, targetFolder) =>
            void run(async () => {
              const paths = entries
                .map((item) => item.path)
                .filter((path) => !entries.some((other) => path.startsWith(`${other.path}/`)))
              for (const path of paths) {
                const targetPath = `${targetFolder ? `${targetFolder.path}/` : ''}${path.split('/').pop()}`
                if (targetPath !== path) await api.files.renamePath(path, targetPath)
              }
              setAssistantSelected([])
            })
          }
          onOpen={(item, options) => {
            const object = items.find((candidate) => candidate.path === item.path)
            if (object) open(object, options)
          }}
          onToggleStar={(item) => {
            const id = items.find((entry) => entry.path === item.path)?.id
            if (!id) return
            const next = stars.includes(id) ? stars.filter((value) => value !== id) : [...stars, id]
            setStars(next)
            localStorage.setItem(`beacon:workspace-stars:${vault.rootPath}`, JSON.stringify(next))
          }}
          contextActions={(item) => (
            <ActionMenuItems variant="context" groups={managementActions(item)} />
          )}
          actions={(item) => (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon" variant="ghost" aria-label={`Manage ${item.name}`}>
                  <MoreHorizontal size={16} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <ActionMenuItems variant="dropdown" groups={managementActions(item)} />
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        />
        {!loading && !visible.length ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            No matching files. Use Create to add a Doc, Sheet, Drawing, or folder.
          </p>
        ) : null}
      </div>
      {createDialog}
      <Dialog
        open={operation !== null}
        onOpenChange={(open) => {
          if (!open) setOperation(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {operation?.kind === 'move'
                ? 'Rename or move item'
                : operation?.item.kind === 'project'
                  ? 'Remove Project designation'
                  : operation?.items && operation.items.length > 1
                    ? `Move ${operation.items.length} items to trash`
                    : 'Move item to trash'}
            </DialogTitle>
            <DialogDescription>
              {operation?.kind === 'move'
                ? 'Enter its new path within Workspace. File identities and Project references stay attached.'
                : operation?.item.kind === 'project'
                  ? 'The folder and its content remain. Its tasks become unassigned, and the project.md marker is recoverable.'
                  : 'The item will remain recoverable in the vault trash.'}
            </DialogDescription>
          </DialogHeader>
          {operation?.kind === 'move' ? (
            <Input
              value={newPath}
              onChange={(event) => setNewPath(event.target.value)}
              aria-label="New Workspace path"
            />
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOperation(null)}>
              Cancel
            </Button>
            <Button
              disabled={
                busy ||
                (operation?.kind === 'move' && (!newPath.trim() || newPath === operation.item.path))
              }
              onClick={() =>
                void run(async () => {
                  if (!operation) return
                  if (operation.kind === 'move')
                    await api.files.renamePath(operation.item.path, newPath.trim())
                  else if (operation.item.kind === 'project')
                    await api.projects.delete({
                      projectId: operation.item.projectId!,
                      linkedTasks: 'unassign'
                    })
                  else
                    await api.files.deletePaths(
                      (operation.items ?? [operation.item]).map((item) => item.path)
                    )
                  setOperation(null)
                })
              }
            >
              {operation?.kind === 'move' ? 'Move item' : 'Confirm'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
