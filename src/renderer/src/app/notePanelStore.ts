import { create } from 'zustand'
import type { WorkspaceNoteEditorHandle } from '../components/WorkspaceNoteEditor'
import type { NoteOutlineItem } from '../lib/noteOutline'

export const useNotePanel = create<{
  outline: NoteOutlineItem[]
  handle: { current: WorkspaceNoteEditorHandle | null }
}>(() => ({ outline: [], handle: { current: null } }))

export function flushWorkspaceNote(): Promise<void> | null {
  return useNotePanel.getState().handle.current?.flush() ?? null
}
