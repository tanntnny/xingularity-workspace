import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { AppShell, AppTitleBar } from '@xingular/ui/shell'
import {
  DocumentWorkspace,
  DocumentWorkspaceMain,
  DocumentWorkspaceMainContent,
  DocumentWorkspaceMainHeader,
  WorkspaceContextProvider,
  WorkspacePageArea
} from '@xingular/ui/ui/document-workspace'
import { Toaster } from '@xingular/ui/ui/sonner'
import { getAppFontOption, getCodeFontOption } from '../../shared/fontCatalog'
import {
  type WorkspaceNoteSummary,
  isOpenedFolderId,
  joinRelPath,
  parentDir,
  resolveNoteLink,
  stripFileExtension
} from '../../shared/workspaceFiles'
import { renamedPath } from './app/fileActions'
import { reportError } from './app/workspaceStore'
import {
  WorkspaceNoteEditor,
  type WorkspaceNoteEditorHandle
} from './components/WorkspaceNoteEditor'
import type { DocumentQuery } from './lib/documentQuery'
import { requireWorkspaceApi, useAppPlatform } from './platform'

export type DocumentWindowProps = DocumentQuery

/** One markdown file opened from Finder (or a link), with only the note editor around it. */
export function DocumentWindow({
  folderId,
  relPath: initialRelPath
}: DocumentWindowProps): ReactElement {
  const platform = useAppPlatform()
  const [relPath, setRelPath] = useState(initialRelPath)
  const [notes, setNotes] = useState<WorkspaceNoteSummary[]>([])
  const [changeToken, setChangeToken] = useState(0)
  const handleRef = useRef<WorkspaceNoteEditorHandle | null>(null)
  const relPathRef = useRef(relPath)
  const stored = !isOpenedFolderId(folderId)

  useEffect(() => {
    const api = requireWorkspaceApi()
    api.app.signalRendererReady()
    void api.preferences.get().then((preferences) => {
      const root = document.documentElement.style
      root.setProperty('--app-font-family', getAppFontOption(preferences.fontFamily).cssFamily)
      root.setProperty(
        '--code-font-family',
        getCodeFontOption(preferences.codeFontFamily).cssFamily
      )
    })
    const offClose = api.app.onPrepareToClose((request) => {
      const flushed = handleRef.current?.flush() ?? Promise.resolve()
      void flushed
        .then(() => api.app.respondToPrepareToClose({ requestId: request.requestId, ok: true }))
        .catch((error: unknown) =>
          api.app.respondToPrepareToClose({
            requestId: request.requestId,
            ok: true,
            error: error instanceof Error ? error.message : String(error)
          })
        )
    })
    const offFiles = api.files.onChanged((event) => {
      if (event.origin !== 'external' || event.folderId !== folderId) return
      if (event.relPath === relPathRef.current) setChangeToken((token) => token + 1)
    })
    return () => {
      offClose()
      offFiles()
    }
  }, [folderId])

  // Notes in a Workspace folder can link and mention each other; a loose file has no neighbours.
  useEffect(() => {
    if (!stored) return
    void requireWorkspaceApi()
      .files.notes(folderId)
      .then(setNotes)
      .catch(() => setNotes([]))
  }, [folderId, stored])

  useEffect(() => {
    relPathRef.current = relPath
    document.title = relPath.split('/').pop() ?? relPath
  }, [relPath])

  const openNoteLink = useCallback(
    (target: string): void => {
      const found = stored ? resolveNoteLink(notes, target) : null
      const name = stripFileExtension(target.trim()).replace(/^\/+/, '')
      if (!found && !name) return
      const next = found ?? joinRelPath(parentDir(relPathRef.current), `${name}.md`)
      void requireWorkspaceApi()
        .files.openDocument({ folderId, relPath: next })
        .catch((error: unknown) => reportError(error, 'The linked note could not be opened'))
    },
    [folderId, notes, stored]
  )

  const rename = useCallback(
    async (name: string): Promise<void> => {
      const current = relPathRef.current
      const toRelPath = renamedPath(current, name)
      if (!toRelPath) return
      try {
        await requireWorkspaceApi().files.move({ folderId, relPath: current, toRelPath })
        setRelPath(toRelPath)
      } catch (error) {
        reportError(error, 'The note could not be renamed')
      }
    },
    [folderId]
  )

  const macos = platform.api?.ui.platform === 'darwin'

  return (
    <WorkspaceContextProvider hasPanel={false}>
      <AppShell
        className="text-foreground antialiased"
        titleBar={<AppTitleBar windowControlsInset={macos} />}
      >
        <WorkspacePageArea>
          <DocumentWorkspace hasPanel={false} data-testid="document-window">
            <DocumentWorkspaceMainHeader />
            <DocumentWorkspaceMain>
              <DocumentWorkspaceMainContent>
                <WorkspaceNoteEditor
                  key={`${folderId}:${relPath}`}
                  folderId={folderId}
                  relPath={relPath}
                  notes={notes}
                  externalChangeToken={changeToken}
                  handleRef={handleRef}
                  onOpenNote={openNoteLink}
                  onRename={rename}
                />
              </DocumentWorkspaceMainContent>
            </DocumentWorkspaceMain>
          </DocumentWorkspace>
        </WorkspacePageArea>
      </AppShell>
      <Toaster position="bottom-right" richColors closeButton />
    </WorkspaceContextProvider>
  )
}
