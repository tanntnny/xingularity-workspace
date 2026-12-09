import { forwardRef, lazy, Suspense, type ReactElement } from 'react'
import type { EditorProps, NoteEditorHandle } from '@xingular/ui/editor/components/Editor'

export type {
  EditorProps,
  NoteEditorHandle,
  NoteEditorMode,
  NoteEditorTextTarget,
  NoteVimMode
} from '@xingular/ui/editor/components/Editor'

// CodeMirror, KaTeX and the note preview are heavy: load them with the first editor, not the shell.
const LazyEditor = lazy(() =>
  import('@xingular/ui/editor/components/Editor').then((module) => ({ default: module.Editor }))
)

export const Editor = forwardRef<NoteEditorHandle, EditorProps>(
  function Editor(props, ref): ReactElement {
    return (
      <Suspense fallback={<div className="h-full w-full" aria-hidden="true" />}>
        <LazyEditor {...props} ref={ref} />
      </Suspense>
    )
  }
)
