import type { SpreadsheetRow, SpreadsheetSelection } from '@xingular/ui/ui/spreadsheet-grid'
import type { AssistantDraft } from '../../../shared/assistant'
import {
  sheetDocumentSchema,
  type SheetColumn,
  type SheetDocument,
  type SheetRow,
  type SheetTab
} from '../../../shared/workspaceObjects'
import { parseSheetCell } from '../../../shared/sheetEditing'

function range(
  tab: SheetTab,
  visible: readonly SpreadsheetRow[],
  selection: SpreadsheetSelection | null
): { rows: readonly SpreadsheetRow[]; columns: SheetColumn[] } {
  if (!selection) return { rows: visible, columns: tab.columns }
  const ri = [
    visible.findIndex((row) => row.id === selection.startRow),
    visible.findIndex((row) => row.id === selection.endRow)
  ].sort((a, b) => a - b)
  const ci = [
    tab.columns.findIndex((column) => column.id === selection.startColumn),
    tab.columns.findIndex((column) => column.id === selection.endColumn)
  ].sort((a, b) => a - b)
  if (ri[0] < 0 || ci[0] < 0)
    throw new Error('The selected range is no longer visible. Select it again.')
  return { rows: visible.slice(ri[0], ri[1] + 1), columns: tab.columns.slice(ci[0], ci[1] + 1) }
}

export function assistantSheetSnapshot(
  tab: SheetTab,
  visible: readonly SpreadsheetRow[],
  selection: SpreadsheetSelection | null
): { scope: string; records: Record<string, string>[] } {
  const selected = range(tab, visible, selection)
  return {
    scope:
      `${tab.name} · ${selected.rows.length} ${selection ? 'selected' : 'filtered'} rows · ${selected.columns.map((column) => column.name).join(', ')}`.slice(
        0,
        300
      ),
    records: selected.rows.map((row) =>
      Object.fromEntries(
        selected.columns.map((column) => [
          column.name,
          row.cells[column.id]?.display ?? row.cells[column.id]?.input ?? ''
        ])
      )
    )
  }
}

export function assistantGridChange(
  document: SheetDocument,
  tabId: string,
  draft: Extract<AssistantDraft, { kind: 'grid' }>,
  visible: readonly SpreadsheetRow[],
  selection: SpreadsheetSelection | null,
  mode: 'append' | 'replace'
): SheetDocument {
  const tab = document.tabs.find((tab) => tab.id === tabId)
  if (!tab) throw new Error('The destination tab is unavailable.')
  if (!draft.rows.length || draft.rows.some((row) => row.length !== draft.columns.length))
    throw new Error('Each proposed row must match the draft columns.')
  const selected = range(tab, visible, selection)
  const columns =
    mode === 'replace'
      ? selected.columns
      : draft.columns.map((name) =>
          tab.columns.find(
            (column) =>
              column.name.toLowerCase() === name.toLowerCase() ||
              column.key.toLowerCase() === name.toLowerCase()
          )
        )
  if (columns.some((column) => !column))
    throw new Error(
      'Draft columns must match the destination Sheet. Ask for rows using its column names.'
    )
  if (
    mode === 'replace' &&
    (!selection ||
      selected.rows.length !== draft.rows.length ||
      columns.length !== draft.columns.length)
  )
    throw new Error('The selected range must match the draft dimensions.')
  if (new Set(columns.map((column) => column!.id)).size !== columns.length)
    throw new Error('A draft cannot target the same column twice.')
  const next = structuredClone(document)
  const destination = next.tabs.find((tab) => tab.id === tabId)!
  for (const [index, values] of draft.rows.entries()) {
    let row: SheetRow
    if (mode === 'replace') {
      row = destination.rows.find((row) => row.id === selected.rows[index].id)!
      const readOnly = tab.columns.some(
        (column) =>
          ['source', 'access'].includes(column.key) &&
          ['google', 'read-only'].includes(String(row.cells[column.id]?.value))
      )
      if (readOnly) throw new Error('Imported rows are read-only.')
    } else {
      const defaults: Record<string, unknown> = {
        title: 'Untitled',
        name: 'Untitled',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        priority: 'medium',
        status: 'pending',
        completed: false,
        reminders: [],
        tags: [],
        dependencyIds: [],
        projectIds: []
      }
      row = { id: crypto.randomUUID(), cells: {} }
      for (const column of tab.columns)
        if (defaults[column.key] !== undefined)
          row.cells[column.id] = { value: defaults[column.key] as never }
      destination.rows.push(row)
    }
    for (const [columnIndex, value] of values.entries()) {
      const column = columns[columnIndex]!
      if (['id', 'source', 'access'].includes(column.key) && tab.role !== 'table')
        throw new Error(
          `The connected field ${column.name} cannot be supplied by an assistant draft.`
        )
      row.cells[column.id] = parseSheetCell(String(value ?? ''), column)
    }
  }
  return sheetDocumentSchema.parse(next)
}
