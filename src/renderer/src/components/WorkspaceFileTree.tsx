import { useMemo, useState, type ReactElement } from 'react'
import { TreeView, type TreeNode } from '@xingular/ui/ui/tree-view'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@xingular/ui/ui/context-menu'
import { ActionMenuItems, type ActionMenuGroup } from '@xingular/ui/ui/action-menu'
import { EmptyState } from '@xingular/ui/ui/empty-state'
import { Button } from '@xingular/ui/ui/button'
import { Input } from '@xingular/ui/ui/input'
import { WorkspaceTextFade } from '@xingular/ui/ui/workspace-text-fade'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@xingular/ui/ui/alert-dialog'
import {
  ExcalidrawFileIcon,
  FolderDuotone,
  FolderInput,
  FolderOpenDuotone,
  FolderPlus,
  FolderOff,
  HardDrive,
  MarkdownFileIcon,
  Pencil,
  Plus,
  Trash2
} from '@xingular/ui/ui/icons'
import { cn } from '@xingular/ui/lib/utils'
import {
  type WorkspaceFileNode,
  type WorkspaceFolder,
  fileDisplayName,
  joinRelPath,
  parentDir
} from '../../../shared/workspaceFiles'
import type { FileSelection } from '../app/navigation'
import * as fileActions from '../app/fileActions'

type NodeKind = 'root' | 'folder' | 'note' | 'drawing'

interface FileTreeNode extends TreeNode {
  id: string
  kind: NodeKind
  folderId: string
  relPath: string
  name: string
  available: boolean
  children?: FileTreeNode[]
}

function fileNodeId(folderId: string, relPath: string): string {
  return relPath ? `${folderId}:${relPath}` : `root:${folderId}`
}

function toTreeNodes(folderId: string, nodes: readonly WorkspaceFileNode[]): FileTreeNode[] {
  return nodes.map((node) => ({
    id: fileNodeId(folderId, node.relPath),
    kind: node.kind,
    folderId,
    relPath: node.relPath,
    name: node.kind === 'folder' ? node.name : fileDisplayName(node.relPath),
    available: true,
    children: node.children ? toTreeNodes(folderId, node.children) : undefined
  }))
}

type Dialog =
  | { kind: 'rename'; node: FileTreeNode; value: string }
  | { kind: 'delete'; node: FileTreeNode }
  | { kind: 'remove-folder'; node: FileTreeNode }
  | null

export interface WorkspaceFileTreeProps {
  folders: readonly WorkspaceFolder[]
  trees: Readonly<Record<string, WorkspaceFileNode[]>>
  selection: FileSelection | null
  onSelect: (selection: FileSelection) => void
}

export function WorkspaceFileTree({
  folders,
  trees,
  selection,
  onSelect
}: WorkspaceFileTreeProps): ReactElement {
  const [dialog, setDialog] = useState<Dialog>(null)
  const nodes = useMemo<FileTreeNode[]>(
    () =>
      folders.map((folder) => ({
        id: fileNodeId(folder.id, ''),
        kind: 'root',
        folderId: folder.id,
        relPath: '',
        name: folder.name,
        available: folder.available,
        children: folder.available ? toTreeNodes(folder.id, trees[folder.id] ?? []) : []
      })),
    [folders, trees]
  )
  const byId = useMemo(() => {
    const map = new Map<string, FileTreeNode>()
    const walk = (list: readonly FileTreeNode[]): void =>
      list.forEach((node) => {
        map.set(node.id, node)
        walk(node.children ?? [])
      })
    walk(nodes)
    return map
  }, [nodes])

  const selectedId = selection
    ? fileNodeId(selection.folderId, selection.kind === 'root' ? '' : selection.relPath)
    : null

  const select = (node: FileTreeNode): void => {
    if (node.kind === 'root') onSelect({ kind: 'root', folderId: node.folderId })
    else if (node.kind === 'folder')
      onSelect({ kind: 'folder', folderId: node.folderId, relPath: node.relPath })
    else onSelect({ kind: 'file', folderId: node.folderId, relPath: node.relPath })
  }

  const move = (sourceId: string, targetId: string | null): void => {
    const source = byId.get(sourceId)
    const target = targetId ? byId.get(targetId) : null
    if (!source || !target || source.kind === 'root') return
    const dir =
      target.kind === 'root'
        ? ''
        : target.kind === 'folder'
          ? target.relPath
          : parentDir(target.relPath)
    const name = source.relPath.split('/').pop() ?? source.relPath
    void fileActions.moveEntry(source, target.folderId, joinRelPath(dir, name))
  }

  const menuGroups = (node: FileTreeNode): ActionMenuGroup[] => {
    const dir =
      node.kind === 'root' || node.kind === 'folder' ? node.relPath : parentDir(node.relPath)
    const create: ActionMenuGroup = {
      id: 'create',
      items: [
        {
          id: 'new-note',
          label: 'New note',
          icon: <MarkdownFileIcon aria-hidden="true" />,
          testId: `file-menu-new-note:${node.id}`,
          onSelect: () => void fileActions.createEntry(node.folderId, dir, 'note')
        },
        {
          id: 'new-drawing',
          label: 'New drawing',
          icon: <ExcalidrawFileIcon aria-hidden="true" />,
          onSelect: () => void fileActions.createEntry(node.folderId, dir, 'drawing')
        },
        {
          id: 'new-folder',
          label: 'New folder',
          icon: <FolderPlus aria-hidden="true" />,
          onSelect: () => void fileActions.createEntry(node.folderId, dir, 'folder')
        }
      ]
    }
    const reveal: ActionMenuGroup = {
      id: 'reveal',
      items: [
        {
          id: 'reveal',
          label: 'Show in file manager',
          icon: <HardDrive aria-hidden="true" />,
          onSelect: () => fileActions.revealEntry(node.folderId, node.relPath || undefined)
        }
      ]
    }
    if (node.kind === 'root') {
      return [
        ...(node.available ? [create, reveal] : []),
        {
          id: 'folder',
          items: [
            {
              id: 'rename',
              label: 'Rename…',
              icon: <Pencil aria-hidden="true" />,
              onSelect: () => setDialog({ kind: 'rename', node, value: node.name })
            },
            {
              id: 'relocate',
              label: 'Change location…',
              icon: <FolderInput aria-hidden="true" />,
              onSelect: () => void fileActions.relocateFolder(node.folderId)
            },
            {
              id: 'remove',
              label: 'Remove from Workspace',
              icon: <FolderOff aria-hidden="true" />,
              destructive: true,
              testId: `file-menu-remove-folder:${node.folderId}`,
              onSelect: () => setDialog({ kind: 'remove-folder', node })
            }
          ]
        }
      ]
    }
    return [
      ...(node.kind === 'folder' ? [create] : []),
      {
        id: 'edit',
        items: [
          {
            id: 'rename',
            label: 'Rename…',
            icon: <Pencil aria-hidden="true" />,
            testId: `file-menu-rename:${node.id}`,
            onSelect: () => setDialog({ kind: 'rename', node, value: node.name })
          },
          {
            id: 'delete',
            label: 'Move to Trash',
            icon: <Trash2 aria-hidden="true" />,
            destructive: true,
            testId: `file-menu-delete:${node.id}`,
            onSelect: () => setDialog({ kind: 'delete', node })
          }
        ]
      },
      reveal
    ]
  }

  const icon = (node: FileTreeNode, expanded: boolean): ReactElement => {
    const className = 'size-4 shrink-0 text-muted-foreground'
    if (node.kind === 'note') return <MarkdownFileIcon className={className} aria-hidden="true" />
    if (node.kind === 'drawing')
      return <ExcalidrawFileIcon className={className} aria-hidden="true" />
    if (node.kind === 'root' && !node.available)
      return <FolderOff className={className} aria-hidden="true" />
    return expanded ? (
      <FolderOpenDuotone className={className} aria-hidden="true" />
    ) : (
      <FolderDuotone className={className} aria-hidden="true" />
    )
  }

  const commitDialog = (): void => {
    if (!dialog) return
    if (dialog.kind === 'rename') {
      const value = dialog.value.trim()
      if (!value) return
      if (dialog.node.kind === 'root') void fileActions.renameFolder(dialog.node.folderId, value)
      else void fileActions.renameEntry(dialog.node, value)
    } else if (dialog.kind === 'delete') {
      void fileActions.deleteEntry(dialog.node)
    } else {
      void fileActions.removeFolder(dialog.node.folderId)
    }
    setDialog(null)
  }

  return (
    <div className="flex min-h-0 flex-col gap-2" data-testid="workspace-file-tree">
      {folders.length === 0 ? (
        <EmptyState
          icon={FolderPlus}
          title="No folders yet"
          description="Add a folder of markdown notes to browse and edit it here."
          action={
            <Button type="button" size="sm" onClick={() => void fileActions.addFolder()}>
              <FolderPlus aria-hidden="true" />
              Add folder
            </Button>
          }
        />
      ) : (
        <TreeView
          nodes={nodes}
          label="Workspace folders"
          collapseByDefault
          toggleOnSelect
          defaultExpanded={nodes.map((node) => node.id)}
          selectedId={selectedId}
          onSelect={select}
          onMove={move}
          canDrag={(node) => node.kind !== 'root'}
          renderNode={(node, state) => (
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <div
                  className={cn(
                    'group flex min-w-0 items-center gap-1.5 py-0.5 text-sm',
                    node.kind === 'root' && 'font-medium',
                    !node.available && 'text-muted-foreground'
                  )}
                  data-testid={`file-node:${node.id}`}
                  title={node.kind === 'root' && !node.available ? 'Folder not found' : undefined}
                >
                  {icon(node, state.expanded)}
                  <WorkspaceTextFade className="min-w-0 flex-1">{node.name}</WorkspaceTextFade>
                  {node.kind === 'root' && node.available ? (
                    <Button
                      type="button"
                      variant="rowAction"
                      size="icon"
                      className="hidden size-5 shrink-0 group-hover:inline-flex"
                      aria-label={`New note in ${node.name}`}
                      data-testid={`file-root-new-note:${node.folderId}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        void fileActions.createEntry(node.folderId, '', 'note')
                      }}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ActionMenuItems groups={menuGroups(node)} variant="context" />
              </ContextMenuContent>
            </ContextMenu>
          )}
        />
      )}

      <AlertDialog open={Boolean(dialog)} onOpenChange={(open) => !open && setDialog(null)}>
        <AlertDialogContent data-testid="file-tree-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {dialog?.kind === 'rename'
                ? `Rename ${dialog.node.name}`
                : dialog?.kind === 'delete'
                  ? `Move ${dialog.node.name} to the Trash?`
                  : `Remove ${dialog?.node.name ?? ''} from the Workspace?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {dialog?.kind === 'rename'
                ? dialog.node.kind === 'root'
                  ? 'Changes the name shown in the app. The folder on disk keeps its name.'
                  : 'Links written as [[name]] in other notes are not updated.'
                : dialog?.kind === 'delete'
                  ? 'You can restore it from the system Trash.'
                  : 'Its files stay on disk. You can add the folder again at any time.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {dialog?.kind === 'rename' ? (
            <Input
              autoFocus
              aria-label="Name"
              data-testid="file-rename-input"
              value={dialog.value}
              onChange={(event) => setDialog({ ...dialog, value: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  commitDialog()
                }
              }}
            />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction data-testid="file-tree-dialog-confirm" onClick={commitDialog}>
              {dialog?.kind === 'rename'
                ? 'Rename'
                : dialog?.kind === 'delete'
                  ? 'Move to Trash'
                  : 'Remove'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
