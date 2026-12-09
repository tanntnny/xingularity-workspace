import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement
} from 'react'
import { Button } from '@xingular/ui/ui/button'
import { WorkspaceHeaderSecondaryActions } from '@xingular/ui/ui/document-workspace'
import { TabToggleGroup, TabToggleGroupItem } from '@xingular/ui/ui/tab-toggle-group'
import { WorkspaceReadingWidth } from '@xingular/ui/workspace'
import { CircleAlert } from '@xingular/ui/ui/icons'
import { replaceNoteBody, splitNoteContent } from '../../../shared/noteContent'
import { listTagsFromMarkdown, upsertTagsInMarkdown } from '../../../shared/noteTags'
import type { NoteListItem } from '../../../shared/types'
import {
  type WorkspaceNoteSummary,
  fileDisplayName,
  parentDir,
  resolveNoteImageSource
} from '../../../shared/workspaceFiles'
import { requireWorkspaceApi } from '../platform'
import { reportError } from '../app/workspaceStore'
import * as fileActions from '../app/fileActions'
import { extractNoteOutlineFromMarkdown, type NoteOutlineItem } from '../lib/noteOutline'
import { Editor, type NoteEditorHandle, type NoteEditorMode } from './Editor'
import { InlineEditableText } from './InlineEditableText'
import { TagEditor } from './TagEditor'

const SAVE_DEBOUNCE_MS = 500

type Conflict = { kind: 'changed-on-disk' } | { kind: 'deleted' } | null

export interface WorkspaceNoteEditorHandle {
  jumpToOutlineIndex: (index: number) => void
  /** Saves pending edits; resolves once the file on disk is current. */
  flush: () => Promise<void>
}

export interface WorkspaceNoteEditorProps {
  folderId: string
  relPath: string
  /** Notes in the same folder, for [[mentions]] and tag suggestions. */
  notes: readonly WorkspaceNoteSummary[]
  /** Increases when something outside the app changed this file. */
  externalChangeToken: number
  handleRef?: React.MutableRefObject<WorkspaceNoteEditorHandle | null>
  onOutlineChange?: (items: NoteOutlineItem[]) => void
  onOpenNote: (relPath: string) => void
  onFindTag?: (tag: string) => void
  /** Renames the file; defaults to renaming it in the Workspace tree. */
  onRename?: (name: string) => Promise<void>
}

function toNoteListItems(notes: readonly WorkspaceNoteSummary[]): NoteListItem[] {
  return notes.map((note) => ({
    relPath: note.relPath,
    name: fileDisplayName(note.relPath),
    dir: parentDir(note.relPath),
    createdAt: note.updatedAt,
    updatedAt: note.updatedAt,
    tags: note.tags
  }))
}

function attachmentMarkdown(name: string, markdownPath: string): string {
  return /\.(avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(name)
    ? `![${name}](${markdownPath})`
    : `[${name}](${markdownPath})`
}

/**
 * A markdown note open for editing; saves as you type and notices edits made elsewhere.
 * Mount one per file (key it by folder and path) so pending saves always reach the right file.
 */
export function WorkspaceNoteEditor({
  folderId,
  relPath,
  notes,
  externalChangeToken,
  handleRef,
  onOutlineChange,
  onOpenNote,
  onFindTag,
  onRename
}: WorkspaceNoteEditorProps): ReactElement {
  const api = requireWorkspaceApi().files
  const [loadedBody, setLoadedBody] = useState<string | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const [mode, setMode] = useState<NoteEditorMode>('live')
  const [conflict, setConflict] = useState<Conflict>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const editorRef = useRef<NoteEditorHandle | null>(null)
  const markdownRef = useRef('')
  const savedMarkdownRef = useRef('')
  const revisionRef = useRef<string | null>(null)
  const timerRef = useRef<number | null>(null)
  const savingRef = useRef<Promise<void>>(Promise.resolve())
  const conflictRef = useRef<Conflict>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const findToolbarRef = useRef<HTMLDivElement | null>(null)
  /** The file this editor session is open on; only the load effect moves it. */
  const pathRef = useRef({ folderId, relPath })
  const saveRef = useRef<(force?: boolean) => Promise<void>>(() => Promise.resolve())
  const onOutlineChangeRef = useRef(onOutlineChange)
  onOutlineChangeRef.current = onOutlineChange
  conflictRef.current = conflict

  const isDirty = (): boolean => markdownRef.current !== savedMarkdownRef.current

  const applyLoaded = useCallback((content: string, revision: string): void => {
    markdownRef.current = content
    savedMarkdownRef.current = content
    revisionRef.current = revision
    setTags(listTagsFromMarkdown(content))
    setLoadedBody(splitNoteContent(content).body)
    onOutlineChangeRef.current?.(extractNoteOutlineFromMarkdown(content))
    setConflict(null)
  }, [])

  const save = useCallback(
    (force = false): Promise<void> => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
      const run = async (): Promise<void> => {
        if (!isDirty() || (conflictRef.current && !force)) return
        const content = markdownRef.current
        const target = pathRef.current
        try {
          const result = await api.write({
            ...target,
            content,
            ...(force || !revisionRef.current ? {} : { expectedRevision: revisionRef.current })
          })
          if (
            pathRef.current.folderId !== target.folderId ||
            pathRef.current.relPath !== target.relPath
          ) {
            return
          }
          revisionRef.current = result.revision
          savedMarkdownRef.current = content
          if (force) setConflict(null)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (/changed on disk/i.test(message)) setConflict({ kind: 'changed-on-disk' })
          else if (/not found/i.test(message)) setConflict({ kind: 'deleted' })
          else reportError(error, 'The note could not be saved')
        }
      }
      savingRef.current = savingRef.current.then(run, run)
      return savingRef.current
    },
    [api]
  )
  saveRef.current = save

  const scheduleSave = useCallback((): void => {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => void save(), SAVE_DEBOUNCE_MS)
  }, [save])

  const flush = useCallback(async (): Promise<void> => {
    const snapshot = await editorRef.current?.flushPendingChanges()
    if (snapshot) markdownRef.current = replaceNoteBody(markdownRef.current, snapshot.content)
    await save()
    if (isDirty()) throw new Error('Resolve the note save conflict before leaving this note.')
  }, [save])

  useEffect(() => {
    if (!handleRef) return
    handleRef.current = {
      jumpToOutlineIndex: (index) => editorRef.current?.jumpToOutlineIndex(index),
      flush
    }
    return () => {
      handleRef.current = null
    }
  }, [flush, handleRef])

  // Capture the editor's latest pending snapshot before its child is unmounted.
  useLayoutEffect(
    () => () => {
      void flush().catch(() => undefined)
    },
    [flush]
  )

  // Opens the note once per file, and saves what is pending when the editor goes away.
  // A save refreshes the folder tree and note list, which re-renders this component; that must
  // never reload the note, or it would remount the editor and drop focus, caret and scroll.
  useEffect(() => {
    let cancelled = false
    pathRef.current = { folderId, relPath }
    setLoadedBody(null)
    setLoadError(null)
    setConflict(null)
    void api
      .read(folderId, relPath)
      .then((file) => {
        if (cancelled || file.revision === revisionRef.current) return
        applyLoaded(file.content, file.revision)
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      cancelled = true
      void saveRef.current()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, folderId, relPath])

  // Something else changed the file: reload it in place, unless there are unsaved edits.
  useEffect(() => {
    if (externalChangeToken === 0) return
    let cancelled = false
    void api
      .read(folderId, relPath)
      .then(async (file) => {
        if (cancelled || file.revision === revisionRef.current) return
        // The editor publishes snapshots on a timer; capture the latest text first so keystrokes
        // from the last moment count as unsaved edits instead of being replaced.
        const snapshot = await editorRef.current?.flushPendingChanges()
        if (snapshot) markdownRef.current = replaceNoteBody(markdownRef.current, snapshot.content)
        if (cancelled) return
        if (isDirty()) setConflict({ kind: 'changed-on-disk' })
        else applyLoaded(file.content, file.revision)
      })
      .catch(() => {
        if (!cancelled) setConflict({ kind: 'deleted' })
      })
    return () => {
      cancelled = true
    }
    // Only a new external change should trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalChangeToken])

  const reloadFromDisk = (): void => {
    void api
      .read(folderId, relPath)
      .then((file) => applyLoaded(file.content, file.revision))
      .catch((error: unknown) => reportError(error))
  }

  const editorNotes = useMemo(() => toNoteListItems(notes), [notes])
  const availableTags = useMemo(
    () => Array.from(new Set(notes.flatMap((note) => note.tags))).sort(),
    [notes]
  )

  if (loadError) {
    return (
      <div
        className="grid h-full place-items-center p-8 text-sm text-muted-foreground"
        role="alert"
      >
        {loadError}
      </div>
    )
  }

  return (
    <>
      <WorkspaceHeaderSecondaryActions>
        <TabToggleGroup
          value={mode}
          onValueChange={(value) => {
            if (value === 'live' || value === 'source') setMode(value)
          }}
          aria-label="Note editor mode"
          data-testid="note-editor-mode-tabs"
          className="max-w-none"
        >
          <TabToggleGroupItem value="live" data-testid="note-editor-mode-tab:live">
            Live Preview
          </TabToggleGroupItem>
          <TabToggleGroupItem value="source" data-testid="note-editor-mode-tab:source">
            Source
          </TabToggleGroupItem>
        </TabToggleGroup>
      </WorkspaceHeaderSecondaryActions>
      <div
        ref={scrollRef}
        className="h-full min-h-0 min-w-0 overflow-y-auto overflow-x-hidden"
        data-testid="note-editor-scroll"
      >
        <WorkspaceReadingWidth className="note-editor-surface flex min-h-full max-w-[var(--md-reading-width)] flex-col px-8">
          <div ref={findToolbarRef} className="pointer-events-none sticky top-3 z-30 h-0" />
          {conflict ? (
            <div
              role="alert"
              data-testid="note-conflict-banner"
              className="mt-4 flex flex-wrap items-center gap-2 rounded-surface border border-border bg-panel px-3 py-2 text-sm"
            >
              <CircleAlert className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                {conflict.kind === 'deleted'
                  ? 'This note was moved or deleted outside the app.'
                  : 'This note changed outside the app while you were editing.'}
              </span>
              {conflict.kind === 'changed-on-disk' ? (
                <Button type="button" size="sm" variant="outline" onClick={reloadFromDisk}>
                  Load their version
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                data-testid="note-conflict-keep-mine"
                onClick={() => void save(true)}
              >
                {conflict.kind === 'deleted' ? 'Save my copy' : 'Keep mine'}
              </Button>
            </div>
          ) : null}
          <header className="shrink-0 pb-4 pt-8" data-testid="note-title-area">
            <InlineEditableText
              value={fileDisplayName(relPath)}
              onCommit={async (name) => {
                await flush()
                if (onRename) await onRename(name)
                else await fileActions.renameEntry({ folderId, relPath }, name)
              }}
              displayAs="h1"
              displayClassName="m-0 min-w-0 cursor-text text-3xl font-bold text-foreground hover:text-primary"
              inputClassName="m-0 h-auto min-w-0 flex-1 text-3xl font-bold text-foreground caret-primary focus-visible:border-transparent focus-visible:bg-transparent focus-visible:ring-0"
              inputVariant="ghost"
              title="Click to rename"
            />
            <div className="flex flex-wrap items-center gap-2 pt-3">
              <TagEditor
                value={tags}
                availableTags={availableTags}
                onChange={(next) => {
                  setTags(next)
                  markdownRef.current = upsertTagsInMarkdown(markdownRef.current, next)
                  void save()
                }}
                onFind={onFindTag}
                label="Note tags"
                testId="note-tags-editor"
                className="min-w-0"
              />
            </div>
          </header>
          <div className="flex-1 pb-16 pt-2" data-testid="note-editor-content">
            {loadedBody !== null ? (
              <Editor
                key={`${folderId}:${relPath}`}
                ref={editorRef}
                className="note-page-editor"
                density="compact"
                mode={mode}
                initialContent={loadedBody}
                findToolbarContainerRef={findToolbarRef}
                findScrollContainerRef={scrollRef}
                currentNotePath={relPath}
                notes={editorNotes}
                vimModeEnabled={false}
                vimKeyMappings={[]}
                onDirty={scheduleSave}
                onSnapshotChange={(snapshot) => {
                  markdownRef.current = replaceNoteBody(markdownRef.current, snapshot.content)
                  onOutlineChange?.(extractNoteOutlineFromMarkdown(markdownRef.current))
                  scheduleSave()
                }}
                resolveImageSource={(source) => resolveNoteImageSource(folderId, relPath, source)}
                onPasteImage={async (blob, extension) => {
                  try {
                    const saved = await api.attach({
                      folderId,
                      noteRelPath: relPath,
                      data: new Uint8Array(await blob.arrayBuffer()),
                      extension
                    })
                    return saved.markdownPath
                  } catch (error) {
                    reportError(error, 'The image could not be saved')
                    return null
                  }
                }}
                onDropFile={async (sourcePath) => {
                  try {
                    const saved = await api.attach({ folderId, noteRelPath: relPath, sourcePath })
                    const name = sourcePath.split(/[\\/]/).pop() ?? 'file'
                    return attachmentMarkdown(name, saved.markdownPath)
                  } catch (error) {
                    reportError(error, 'The file could not be attached')
                    return null
                  }
                }}
                onOpenNoteLink={(target) => onOpenNote(target)}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Loading…</p>
            )}
          </div>
        </WorkspaceReadingWidth>
      </div>
    </>
  )
}
