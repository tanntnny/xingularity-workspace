import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement
} from 'react'
import { Button } from '@xingular/ui/ui/button'
import { EmptyState } from '@xingular/ui/ui/empty-state'
import { WorkspacePanelStack } from '@xingular/ui/ui/document-workspace'
import { WorkspacePanelSection } from '@xingular/ui/ui/workspace-panel-section'
import { WorkspaceTextFade } from '@xingular/ui/ui/workspace-text-fade'
import {
  ExcalidrawFileIcon,
  FolderDuotone,
  FolderPlus,
  FolderOff,
  MarkdownFileIcon,
  NotebookPen
} from '@xingular/ui/ui/icons'
import {
  type WorkspaceFileNode,
  type WorkspaceFolder,
  type WorkspaceNoteSummary,
  fileDisplayName,
  resolveNoteLink,
  stripFileExtension,
  workspaceFileKind
} from '../../../shared/workspaceFiles'
import * as fileActions from '../app/fileActions'
import {
  findNode,
  loadNotes,
  loadTree,
  scheduleFolderRefresh,
  useFilesStore
} from '../app/filesStore'
import { useNavigation } from '../app/navigation'
import { WorkspaceFileTree } from '../components/WorkspaceFileTree'
import { WorkspaceNoteEditor } from '../components/WorkspaceNoteEditor'
import { useNotePanel } from '../app/notePanelStore'
import { NoteOutlinePanel } from '../components/NoteOutlinePanel'
import type { NoteOutlineItem } from '../lib/noteOutline'
import { requireWorkspaceApi } from '../platform'

// Excalidraw is only needed once a drawing is open.
const WorkspaceDrawingEditor = lazy(() =>
  import('../components/WorkspaceDrawingEditor').then((module) => ({
    default: module.WorkspaceDrawingEditor
  }))
)
function fileKey(folderId: string, relPath: string): string {
  return `${folderId}:${relPath}`
}

/** Finds the note a [[link]] or link target names, preferring an exact path. */
export interface WorkspaceFilesPageProps {
  folders: readonly WorkspaceFolder[]
}

export function WorkspaceFilesPage({ folders }: WorkspaceFilesPageProps): ReactElement {
  const selection = useNavigation((state) => state.fileSelection)
  const selectFile = useNavigation((state) => state.selectFile)
  const { trees, notes } = useFilesStore()
  const [changeTokens, setChangeTokens] = useState<Record<string, number>>({})
  const selectionRef = useRef(selection)
  selectionRef.current = selection

  const folderKey = folders.map((folder) => `${folder.id}:${folder.available}`).join('|')
  useEffect(() => {
    for (const folder of folders) if (folder.available) void loadTree(folder.id)
    void loadNotes()
    // Reload when the set of folders or their availability changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderKey])

  useEffect(
    () =>
      requireWorkspaceApi().files.onChanged((event) => {
        scheduleFolderRefresh(event.folderId)
        if (event.origin !== 'external') return
        const current = selectionRef.current
        if (current?.kind === 'file' && current.folderId === event.folderId) {
          const key = fileKey(current.folderId, current.relPath)
          setChangeTokens((tokens) => ({ ...tokens, [key]: (tokens[key] ?? 0) + 1 }))
        }
      }),
    []
  )

  // Drop a selection whose folder was removed.
  useEffect(() => {
    if (selection && !folders.some((folder) => folder.id === selection.folderId)) selectFile(null)
  }, [folders, selection, selectFile])

  const folderNotes = useMemo(
    () => (selection ? notes.filter((note) => note.folderId === selection.folderId) : []),
    [notes, selection]
  )

  const openNoteLink = useCallback(
    (target: string): void => {
      if (!selection) return
      const found = resolveNoteLink(folderNotes, target)
      if (found) {
        selectFile({ kind: 'file', folderId: selection.folderId, relPath: found })
        return
      }
      // A link to a note that does not exist yet creates it, next to the folder root.
      const name = stripFileExtension(target.trim()).replace(/^\/+/, '')
      if (!name) return
      void requireWorkspaceApi()
        .files.create({ folderId: selection.folderId, relPath: name, kind: 'note' })
        .then((created) => {
          scheduleFolderRefresh(created.folderId, 0)
          selectFile({ kind: 'file', ...created })
        })
        .catch(() => undefined)
    },
    [folderNotes, selectFile, selection]
  )
  // Stable so a folder refresh (which follows every save) cannot reload the open note.
  const setOutline = useCallback(
    (outline: NoteOutlineItem[]) => useNotePanel.setState({ outline }),
    []
  )

  const content = ((): ReactElement => {
    if (!selection) {
      return (
        <div className="grid h-full place-items-center p-8">
          <EmptyState
            icon={NotebookPen}
            title={folders.length ? 'Choose a note' : 'Bring your notes in'}
            description={
              folders.length
                ? 'Pick a note or drawing on the left, or create a new one.'
                : 'Add a folder of markdown files. Notes stay plain files on disk, separate from projects, tasks and resources.'
            }
            action={
              <Button type="button" size="sm" onClick={() => void fileActions.addFolder()}>
                <FolderPlus aria-hidden="true" />
                Add folder
              </Button>
            }
          />
        </div>
      )
    }
    const folder = folders.find((item) => item.id === selection.folderId)
    if (!folder) {
      return (
        <div className="grid h-full place-items-center p-8" role="status">
          <EmptyState
            icon={FolderOff}
            title="Folder is no longer in Workspace"
            description="Add the folder again or choose another item in the Workspace tree."
          />
        </div>
      )
    }
    if (!folder.available) {
      return (
        <div className="grid h-full place-items-center p-8">
          <EmptyState
            icon={FolderOff}
            title={`${folder.name} is not available`}
            description={
              folder.path
                ? `Nothing was found at ${folder.path}. Reconnect the drive or choose its new location.`
                : 'This folder was added on another device. Choose where it is on this one.'
            }
            action={
              <Button
                type="button"
                size="sm"
                onClick={() => void fileActions.relocateFolder(folder.id)}
              >
                Choose location
              </Button>
            }
          />
        </div>
      )
    }
    if (selection.kind === 'file') {
      const kind = workspaceFileKind(selection.relPath)
      const key = fileKey(selection.folderId, selection.relPath)
      if (kind === 'drawing') {
        return (
          <Suspense fallback={<div className="h-full w-full" aria-hidden="true" />}>
            <WorkspaceDrawingEditor
              key={key}
              folderId={selection.folderId}
              relPath={selection.relPath}
              externalChangeToken={changeTokens[key] ?? 0}
            />
          </Suspense>
        )
      }
      return (
        <WorkspaceNoteEditor
          key={key}
          folderId={selection.folderId}
          relPath={selection.relPath}
          notes={folderNotes}
          externalChangeToken={changeTokens[key] ?? 0}
          handleRef={useNotePanel.getState().handle}
          onOutlineChange={setOutline}
          onOpenNote={openNoteLink}
        />
      )
    }
    const dir = selection.kind === 'folder' ? selection.relPath : ''
    const children =
      selection.kind === 'folder'
        ? (findNode(trees[folder.id], dir)?.children ?? [])
        : (trees[folder.id] ?? [])
    return (
      <FolderOverview
        folder={folder}
        dir={dir}
        nodes={children}
        onOpen={(node) =>
          selectFile({
            kind: node.kind === 'folder' ? 'folder' : 'file',
            folderId: folder.id,
            relPath: node.relPath
          })
        }
      />
    )
  })()

  return (
    <div className="flex h-full min-h-0 gap-2" data-testid="workspace-files-page">
      <aside
        className="flex w-64 shrink-0 flex-col overflow-hidden rounded-shell border border-border bg-panel"
        data-testid="workspace-file-selection-panel"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
          <WorkspaceFileTree
            folders={folders}
            trees={trees}
            selection={selection}
            onSelect={selectFile}
          />
        </div>
      </aside>
      <section className="min-h-0 min-w-0 flex-1">{content}</section>
    </div>
  )
}

function FolderOverview({
  folder,
  dir,
  nodes,
  onOpen
}: {
  folder: WorkspaceFolder
  dir: string
  nodes: readonly WorkspaceFileNode[]
  onOpen: (node: WorkspaceFileNode) => void
}): ReactElement {
  const title = dir ? (dir.split('/').pop() ?? dir) : folder.name
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6" data-testid="folder-overview">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="m-0 min-w-0 flex-1 truncate text-2xl font-bold">{title}</h1>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="folder-new-note"
          onClick={() => void fileActions.createEntry(folder.id, dir, 'note')}
        >
          <MarkdownFileIcon aria-hidden="true" />
          New note
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void fileActions.createEntry(folder.id, dir, 'drawing')}
        >
          <ExcalidrawFileIcon aria-hidden="true" />
          New drawing
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void fileActions.createEntry(folder.id, dir, 'folder')}
        >
          <FolderPlus aria-hidden="true" />
          New folder
        </Button>
      </div>
      {!dir && folder.path ? (
        <p className="m-0 break-all text-xs text-muted-foreground">{folder.path}</p>
      ) : null}
      {nodes.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">This folder is empty.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {nodes.map((node) => {
            const Icon =
              node.kind === 'folder'
                ? FolderDuotone
                : node.kind === 'drawing'
                  ? ExcalidrawFileIcon
                  : MarkdownFileIcon
            return (
              <li key={node.relPath}>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto w-full min-w-0 justify-start gap-2 px-2 py-1.5 text-left text-sm font-normal"
                  onClick={() => onOpen(node)}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <WorkspaceTextFade className="min-w-0 flex-1">
                    {node.kind === 'folder' ? node.name : fileDisplayName(node.relPath)}
                  </WorkspaceTextFade>
                  {node.updatedAt ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {new Date(node.updatedAt).toLocaleDateString()}
                    </span>
                  ) : null}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** Outline and backlinks of the open note. */
export function WorkspaceFilesPanel(): ReactElement | null {
  const selection = useNavigation((state) => state.fileSelection)
  const selectFile = useNavigation((state) => state.selectFile)
  const outline = useNotePanel((state) => state.outline)
  const notes = useFilesStore((state) => state.notes)
  const [backlinks, setBacklinks] = useState<WorkspaceNoteSummary[]>([])
  const file = selection?.kind === 'file' ? selection : null

  useEffect(() => {
    if (!file) return
    let cancelled = false
    void requireWorkspaceApi()
      .files.backlinks(file.folderId, file.relPath)
      .then((found) => !cancelled && setBacklinks(found))
      .catch(() => !cancelled && setBacklinks([]))
    return () => {
      cancelled = true
    }
  }, [file?.folderId, file?.relPath, notes]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!file) return null
  return (
    <WorkspacePanelStack data-testid="note-details-panel">
      <WorkspacePanelSection className="gap-1">
        <h2 className="m-0 text-xs font-medium text-muted-foreground">Outline</h2>
        {outline.length ? (
          <NoteOutlinePanel
            items={outline}
            onJumpToIndex={(index) =>
              useNotePanel.getState().handle.current?.jumpToOutlineIndex(index)
            }
          />
        ) : (
          <p className="m-0 text-sm text-muted-foreground">No headings yet.</p>
        )}
      </WorkspacePanelSection>
      <WorkspacePanelSection className="gap-1" data-testid="note-backlinks">
        <h2 className="m-0 text-xs font-medium text-muted-foreground">
          Linked from {backlinks.length ? `(${backlinks.length})` : ''}
        </h2>
        {backlinks.length ? (
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {backlinks.map((note) => (
              <li key={note.relPath}>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto w-full min-w-0 justify-start gap-2 px-1 py-1 text-left text-sm font-normal"
                  onClick={() =>
                    selectFile({ kind: 'file', folderId: note.folderId, relPath: note.relPath })
                  }
                >
                  <MarkdownFileIcon
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <WorkspaceTextFade className="min-w-0 flex-1">{note.title}</WorkspaceTextFade>
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">No other note links here.</p>
        )}
      </WorkspacePanelSection>
    </WorkspacePanelStack>
  )
}
