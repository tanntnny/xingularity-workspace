import {
  type ComponentProps,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { Excalidraw, serializeAsJSON, THEME } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import {
  parseStoredExcalidrawFileDocument,
  serializeStoredExcalidrawFileDocument
} from '../../../shared/excalidrawFile'
import type { ExcalidrawMetadata, ExcalidrawSessionScene } from '../../../shared/types'
import { requireWorkspaceApi } from '../platform'
import { reportError } from '../app/workspaceStore'

type ExcalidrawOnChange = NonNullable<ComponentProps<typeof Excalidraw>['onChange']>
type ExcalidrawInitialData = NonNullable<ComponentProps<typeof Excalidraw>['initialData']>

const SAVE_DEBOUNCE_MS = 800
const UI_OPTIONS = { canvasActions: { toggleTheme: false } }

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function serializeScene(...args: Parameters<ExcalidrawOnChange>): ExcalidrawSessionScene {
  const [elements, appState, files] = args
  const raw = JSON.parse(serializeAsJSON(elements, appState, files, 'local')) as Record<
    string,
    unknown
  >
  return {
    type: typeof raw.type === 'string' ? raw.type : 'excalidraw',
    version: typeof raw.version === 'number' ? raw.version : 2,
    source: typeof raw.source === 'string' ? raw.source : 'https://excalidraw.com',
    elements: Array.isArray(raw.elements) ? raw.elements : [],
    appState: isRecord(raw.appState) ? raw.appState : {},
    files: isRecord(raw.files) ? raw.files : {}
  }
}

/** What changes the file; selection, zoom and scroll alone do not. */
function contentKey(scene: ExcalidrawSessionScene): string {
  return JSON.stringify([scene.elements, scene.files])
}

export interface WorkspaceDrawingEditorProps {
  folderId: string
  relPath: string
  /** Increases when something outside the app changed this file. */
  externalChangeToken: number
}

/** An .excalidraw file open for drawing. Mount one per file. */
export function WorkspaceDrawingEditor({
  folderId,
  relPath,
  externalChangeToken
}: WorkspaceDrawingEditorProps): ReactElement {
  const api = requireWorkspaceApi().files
  const [loaded, setLoaded] = useState<{ scene: ExcalidrawSessionScene; token: number } | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)
  const metadataRef = useRef<ExcalidrawMetadata | undefined>(undefined)
  const revisionRef = useRef<string | null>(null)
  const savedKeyRef = useRef('')
  const pendingRef = useRef<ExcalidrawSessionScene | null>(null)
  const timerRef = useRef<number | null>(null)
  const savingRef = useRef<Promise<void>>(Promise.resolve())
  const theme = document.documentElement.classList.contains('dark') ? THEME.DARK : THEME.LIGHT

  const apply = useCallback((content: string, revision: string): void => {
    const document = parseStoredExcalidrawFileDocument(content || '{}')
    metadataRef.current = document.metadata
    revisionRef.current = revision
    savedKeyRef.current = contentKey(document.scene)
    pendingRef.current = null
    setLoaded((previous) => ({ scene: document.scene, token: (previous?.token ?? 0) + 1 }))
  }, [])

  const save = useCallback((): Promise<void> => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const run = async (): Promise<void> => {
      const scene = pendingRef.current
      if (!scene) return
      pendingRef.current = null
      const key = contentKey(scene)
      if (key === savedKeyRef.current) return
      try {
        const result = await api.write({
          folderId,
          relPath,
          content: serializeStoredExcalidrawFileDocument({
            version: 1,
            scene,
            ...(metadataRef.current ? { metadata: metadataRef.current } : {})
          })
        })
        revisionRef.current = result.revision
        savedKeyRef.current = key
      } catch (saveError) {
        reportError(saveError, 'The drawing could not be saved')
      }
    }
    savingRef.current = savingRef.current.then(run, run)
    return savingRef.current
  }, [api, folderId, relPath])

  useEffect(() => {
    let cancelled = false
    void api
      .read(folderId, relPath)
      .then((file) => !cancelled && apply(file.content, file.revision))
      .catch((loadError: unknown) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : String(loadError))
      })
    return () => {
      cancelled = true
      void save()
    }
  }, [api, apply, folderId, relPath, save])

  useEffect(() => {
    if (externalChangeToken === 0 || pendingRef.current) return
    void api.read(folderId, relPath).then((file) => {
      if (file.revision !== revisionRef.current && !pendingRef.current) {
        apply(file.content, file.revision)
      }
    })
    // Only a new external change should trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalChangeToken])

  const initialData = useMemo<ExcalidrawInitialData | null>(
    () =>
      loaded
        ? ({
            ...loaded.scene,
            appState: { ...loaded.scene.appState, viewBackgroundColor: 'transparent' },
            scrollToContent: true
          } as ExcalidrawInitialData)
        : null,
    [loaded]
  )

  if (error) {
    return (
      <div
        className="grid h-full place-items-center p-8 text-sm text-muted-foreground"
        role="alert"
      >
        {error}
      </div>
    )
  }

  return (
    <div className="h-full min-h-0 min-w-0" data-testid="drawing-editor" data-file-path={relPath}>
      {initialData && loaded ? (
        <Excalidraw
          key={loaded.token}
          initialData={initialData}
          theme={theme}
          UIOptions={UI_OPTIONS}
          onChange={(...args) => {
            const scene = serializeScene(...args)
            if (contentKey(scene) === savedKeyRef.current) return
            pendingRef.current = scene
            if (timerRef.current) window.clearTimeout(timerRef.current)
            timerRef.current = window.setTimeout(() => void save(), SAVE_DEBOUNCE_MS)
          }}
        />
      ) : (
        <div className="grid h-full place-items-center text-sm text-muted-foreground">
          Loading drawing…
        </div>
      )}
    </div>
  )
}
