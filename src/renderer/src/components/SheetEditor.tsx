import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@xingular/ui'
import { WorkspaceIconButton } from '@xingular/ui/ui/document-workspace'
import { ArrowLeft, Plus, Save, Download, Undo, Redo, RefreshCw } from '@xingular/ui/ui/icons'
import { SpreadsheetGrid, type SpreadsheetSelection } from '@xingular/ui/ui/spreadsheet-grid'
import { useRegisterAssistantSurface } from '../hooks/assistantSurface'
import { assistantRevision, makeAssistantSource } from '../lib/assistantSources'
import { assistantGridChange, assistantSheetSnapshot } from '../lib/assistantSheet'
import { TabToggleGroup, TabToggleGroupItem } from '@xingular/ui/ui/tab-toggle-group'
import {
  createSheetDocument,
  type SheetColumnType,
  type SheetDocument,
  type SheetRow,
  type WorkspaceObjectsApi
} from '../../../shared/workspaceObjects'
import {
  exportSheetCsv,
  parseCsv,
  parseSheetCell,
  rebaseSheetFormulas,
  sheetCellText
} from '../../../shared/sheetEditing'

interface SheetEditorProps {
  api: WorkspaceObjectsApi
  path: string
  vaultRoot: string
  onBack: () => void
  onSaved: () => Promise<void>
}

export function SheetEditor({
  api,
  path,
  vaultRoot,
  onBack,
  onSaved
}: SheetEditorProps): ReactElement {
  const [document, setDocument] = useState<SheetDocument | null>(null)
  const [tabId, setTabId] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('Loading…')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ columnId: string; direction: 'asc' | 'desc' } | null>(null)
  const [calculated, setCalculated] = useState<
    Record<string, Record<string, Record<string, unknown>>>
  >({})
  const [columnName, setColumnName] = useState('')
  const [columnType, setColumnType] = useState<SheetColumnType>('text')
  const revision = useRef<string | null>(null)
  const savedDocument = useRef('')
  const latest = useRef<SheetDocument | null>(null)
  const pending = useRef<Promise<void> | null>(null)
  const blocked = useRef(false)
  const undo = useRef<SheetDocument[]>([])
  const redo = useRef<SheetDocument[]>([])
  const draftKey = `beacon:sheet-draft:${vaultRoot}:${path}`
  const assistantSelection = useRef<SpreadsheetSelection | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const result = await api.readSheet(path)
      let next = result.document
      const rawDraft = localStorage.getItem(draftKey)
      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as { document: SheetDocument; revision: string }
        if (draft.document.id === next.id) {
          next = draft.document
          blocked.current = draft.revision !== result.revision
          if (blocked.current)
            setError(
              'The file changed while this draft was open. Your draft is preserved. Save a copy or reload the file.'
            )
        }
      }
      revision.current = result.revision
      savedDocument.current = JSON.stringify(result.document)
      latest.current = next
      setDocument(next)
      setTabId((id) => (next.tabs.some((tab) => tab.id === id) ? id : next.tabs[0].id))
      setStatus(JSON.stringify(next) === savedDocument.current ? 'Saved' : 'Recovered draft')
    } catch (error) {
      setError(String(error))
    }
  }, [api, draftKey, path])
  useEffect(() => {
    void load()
  }, [load])

  const save = useCallback(async (): Promise<void> => {
    if (pending.current) {
      await pending.current
      return
    }
    const current = latest.current
    if (!current || blocked.current || JSON.stringify(current) === savedDocument.current) return
    const operation = (async (): Promise<void> => {
      setStatus('Saving…')
      try {
        const result = await api.writeSheet(path, current, revision.current)
        revision.current = result.revision
        savedDocument.current = JSON.stringify(result.document)
        if (latest.current === current) {
          latest.current = result.document
          setDocument(result.document)
          localStorage.removeItem(draftKey)
          setStatus('Saved')
        } else {
          localStorage.setItem(
            draftKey,
            JSON.stringify({ document: latest.current, revision: result.revision })
          )
          setStatus('Unsaved changes')
        }
        setError('')
        await onSaved()
      } catch (error) {
        blocked.current = /changed on disk/.test(String(error))
        setError(String(error))
        setStatus('Draft preserved')
      }
    })()
    pending.current = operation
    try {
      await operation
    } finally {
      pending.current = null
    }
  }, [api, draftKey, onSaved, path])

  useEffect(() => {
    if (!document) return
    const timer = window.setTimeout(() => {
      void save()
    }, 600)
    let cancelled = false
    void api
      .calculate(document)
      .then((values) => {
        if (!cancelled) setCalculated(values)
      })
      .catch((error) => {
        if (!cancelled) setError(String(error))
      })
    return () => {
      window.clearTimeout(timer)
      cancelled = true
    }
  }, [api, document, save])
  useEffect(
    () => () => {
      void save()
    },
    [save]
  )

  const change = (next: SheetDocument): void => {
    if (latest.current) {
      undo.current.push(latest.current)
      if (undo.current.length > 100) undo.current.shift()
    }
    redo.current = []
    const rebased = latest.current ? rebaseSheetFormulas(latest.current, next) : next
    latest.current = rebased
    localStorage.setItem(
      draftKey,
      JSON.stringify({ document: rebased, revision: revision.current })
    )
    setDocument(rebased)
    setStatus('Unsaved changes')
  }
  const tab = document?.tabs.find((tab) => tab.id === tabId)
  const rows = useMemo(() => {
    if (!tab) return []
    let rows = tab.rows.map((row, index) => ({
      id: row.id,
      number: index + 1,
      cells: Object.fromEntries(
        tab.columns.map((column) => {
          const cell = row.cells[column.id]
          const recordReadOnly = tab.columns.some(
            (field) =>
              ['source', 'access'].includes(field.key) &&
              ['google', 'read-only'].includes(String(row.cells[field.id]?.value))
          )
          return [
            column.id,
            {
              input: sheetCellText(cell, column),
              ...(cell?.formula
                ? { display: String(calculated[tab.id]?.[row.id]?.[column.id] ?? '…') }
                : {}),
              readOnly: recordReadOnly
            }
          ]
        })
      )
    }))
    if (query.trim())
      rows = rows.filter((row) =>
        Object.values(row.cells).some((cell) =>
          cell.input.toLowerCase().includes(query.toLowerCase())
        )
      )
    if (sort)
      rows.sort(
        (a, b) =>
          (a.cells[sort.columnId]?.input ?? '').localeCompare(
            b.cells[sort.columnId]?.input ?? '',
            undefined,
            { numeric: true }
          ) * (sort.direction === 'asc' ? 1 : -1)
      )
    return rows
  }, [calculated, query, sort, tab])

  const commit = (rowId: string, columnId: string, text: string): void => {
    if (!document || !tab) return
    try {
      const column = tab.columns.find((column) => column.id === columnId)!
      const cell = parseSheetCell(text, column)
      change({
        ...document,
        tabs: document.tabs.map((candidate) =>
          candidate.id !== tab.id
            ? candidate
            : {
                ...tab,
                rows: tab.rows.map((row) =>
                  row.id === rowId ? { ...row, cells: { ...row.cells, [columnId]: cell } } : row
                )
              }
        )
      })
      setError('')
    } catch (error) {
      setError(String(error))
    }
  }

  const newRow = (): SheetRow => {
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
    return {
      id: crypto.randomUUID(),
      cells: Object.fromEntries(
        (tab?.columns ?? []).flatMap((column) =>
          defaults[column.key] === undefined ? [] : [[column.id, { value: defaults[column.key] }]]
        )
      )
    } as SheetRow
  }

  useRegisterAssistantSurface(
    document && tab
      ? {
          origin: `sheet:${path}`,
          title: document.title,
          capture: async () => {
            const snapshot = assistantSheetSnapshot(tab, rows, assistantSelection.current)
            return [
              await makeAssistantSource({
                id: `${path}:${tab.id}`,
                path,
                title: `${document.title} · ${tab.name}`,
                kind: 'sheet',
                scope: snapshot.scope,
                content: JSON.stringify(snapshot.records)
              })
            ]
          },
          prepare: async (draft, sources) => {
            if (draft.kind !== 'grid')
              throw new Error('This editor accepts grid drafts. Ask for rows or formulas.')
            if (blocked.current) throw new Error('Resolve the Sheet conflict before inserting.')
            const expected = JSON.stringify({ ...latest.current, updatedAt: '' })
            const related = sources.find((source) => source.id === `${path}:${tab.id}`)
            const snapshot = assistantSheetSnapshot(tab, rows, assistantSelection.current)
            if (
              related &&
              related.revision !== (await assistantRevision(JSON.stringify(snapshot.records)))
            )
              throw new Error(
                'The Sheet range changed since the request. Refresh context and request a new draft.'
              )
            let append: SheetDocument | null = null
            try {
              append = assistantGridChange(
                document,
                tab.id,
                draft,
                rows,
                assistantSelection.current,
                'append'
              )
            } catch {
              /* A named-column mismatch can still be replaced in an explicitly selected range. */
            }
            let replacement: SheetDocument | null = null
            try {
              replacement = assistantGridChange(
                document,
                tab.id,
                draft,
                rows,
                assistantSelection.current,
                'replace'
              )
            } catch {
              /* Only matching, editable selections offer replacement. */
            }
            if (!append && !replacement)
              throw new Error(
                'Match the draft column names to this Sheet, or select an editable range with the same dimensions.'
              )
            return {
              label: `Destination: ${document.title} · ${tab.name}${tab.role !== 'table' ? ` · ${tab.role} (connected views update; date/reminder fields retain their normal behavior)` : ''}`,
              before: '',
              actions: [
                ...(append ? [{ id: 'append', label: `Insert ${draft.rows.length} rows` }] : []),
                ...(replacement ? [{ id: 'replace', label: 'Replace selected cells' }] : [])
              ],
              commit: async (action) => {
                if (
                  JSON.stringify({ ...latest.current, updatedAt: '' }) !== expected ||
                  blocked.current
                )
                  throw new Error('The Sheet changed. Refresh the preview before inserting.')
                const next = action === 'replace' ? replacement : append
                if (!next) throw new Error('Select a matching range before replacing cells.')
                const result = await api.calculate(next)
                if (JSON.stringify({ ...latest.current, updatedAt: '' }) !== expected)
                  throw new Error('The Sheet changed during validation. Review it again.')
                for (const values of Object.values(result))
                  for (const cells of Object.values(values))
                    for (const value of Object.values(cells))
                      if (
                        typeof value === 'string' &&
                        /^#(?:REF!|VALUE!|NAME\?|DIV\/0!|NUM!|N\/A|ERROR!)/.test(value)
                      )
                        throw new Error(
                          `Formula validation failed: ${value}. Ask for a corrected draft before inserting.`
                        )
                change(next)
              }
            }
          }
        }
      : null
  )

  return (
    <section
      className="flex h-full min-h-0 flex-col gap-3"
      aria-label="Sheet editor"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 's') {
          event.preventDefault()
          void save()
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <WorkspaceIconButton
          label="Back to Workspace"
          onClick={() => {
            void save().then(onBack)
          }}
          icon={<ArrowLeft size={16} />}
        />
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{document?.title ?? path}</h1>
        <span role="status" className="text-xs text-muted-foreground">
          {status}
        </span>
        <WorkspaceIconButton
          label="Save Sheet"
          onClick={() => void save()}
          icon={<Save size={16} />}
        />
        <WorkspaceIconButton
          label="Undo"
          disabled={!undo.current.length}
          onClick={() => {
            const previous = undo.current.pop()
            if (previous && latest.current) {
              redo.current.push(latest.current)
              latest.current = previous
              localStorage.setItem(
                draftKey,
                JSON.stringify({ document: previous, revision: revision.current })
              )
              setDocument(previous)
            }
          }}
          icon={<Undo size={16} />}
        />
        <WorkspaceIconButton
          label="Redo"
          disabled={!redo.current.length}
          onClick={() => {
            const next = redo.current.pop()
            if (next && latest.current) {
              undo.current.push(latest.current)
              latest.current = next
              localStorage.setItem(
                draftKey,
                JSON.stringify({ document: next, revision: revision.current })
              )
              setDocument(next)
            }
          }}
          icon={<Redo size={16} />}
        />
        <WorkspaceIconButton
          label="Export CSV"
          disabled={!tab}
          onClick={() => {
            if (!tab) return
            const url = URL.createObjectURL(
              new Blob([exportSheetCsv(tab)], { type: 'text/csv;charset=utf-8' })
            )
            const link = window.document.createElement('a')
            link.href = url
            link.download = `${tab.name}.csv`
            link.click()
            URL.revokeObjectURL(url)
          }}
          icon={<Download size={16} />}
        />
      </div>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
          <span className="flex-1">{error}</span>
          <Button
            variant="outline"
            onClick={() => {
              localStorage.removeItem(draftKey)
              blocked.current = false
              setError('')
              void load()
            }}
          >
            <RefreshCw size={14} />
            Reload file
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              if (!document) return
              const copyPath = `${path.replace(/\.sheet\.json$/i, '')} copy-${Date.now()}.sheet.json`
              void api
                .writeSheet(
                  copyPath,
                  {
                    ...document,
                    id: crypto.randomUUID(),
                    title: `${document.title} copy`,
                    tabs: document.tabs.map((tab) => ({
                      ...tab,
                      role: 'table',
                      rows: tab.rows.map((row) => ({ ...row, id: crypto.randomUUID() }))
                    }))
                  },
                  null
                )
                .then(() => {
                  localStorage.removeItem(draftKey)
                  onBack()
                })
                .catch((error) => setError(String(error)))
            }}
          >
            Save draft as copy
          </Button>
        </div>
      ) : null}
      {document && tab ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <TabToggleGroup
              value={tabId}
              onValueChange={(value) => {
                if (value) {
                  setTabId(value)
                  setSort(null)
                  setQuery('')
                }
              }}
              aria-label="Sheet tabs"
            >
              {document.tabs.map((tab) => (
                <TabToggleGroupItem key={tab.id} value={tab.id}>
                  {tab.name}
                </TabToggleGroupItem>
              ))}
            </TabToggleGroup>
            <WorkspaceIconButton
              label="Add tab"
              onClick={() => {
                const nextTab = {
                  ...createSheetDocument('', '').tabs[0],
                  id: crypto.randomUUID(),
                  name: `Sheet ${document.tabs.length + 1}`
                }
                change({ ...document, tabs: [...document.tabs, nextTab] })
                setTabId(nextTab.id)
              }}
              icon={<Plus size={16} />}
            />
            <Input
              aria-label="Filter Sheet rows"
              placeholder="Filter rows…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="max-w-xs"
            />
            <Button
              variant="outline"
              onClick={() =>
                change({
                  ...document,
                  tabs: document.tabs.map((candidate) =>
                    candidate.id === tab.id ? { ...tab, rows: [...tab.rows, newRow()] } : candidate
                  )
                })
              }
            >
              Add row
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={columnName}
              onChange={(event) => setColumnName(event.target.value)}
              aria-label="New column name"
              placeholder="New column name"
              className="max-w-xs"
            />
            <Select
              value={columnType}
              onValueChange={(value) => setColumnType(value as SheetColumnType)}
            >
              <SelectTrigger aria-label="Column type" className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[
                  'text',
                  'number',
                  'checkbox',
                  'date',
                  'time',
                  'select',
                  'tags',
                  'reference',
                  'json'
                ].map((type) => (
                  <SelectItem key={type} value={type}>
                    {type}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              disabled={!columnName.trim()}
              onClick={() => {
                const id = crypto.randomUUID()
                change({
                  ...document,
                  tabs: document.tabs.map((candidate) =>
                    candidate.id === tab.id
                      ? {
                          ...tab,
                          columns: [
                            ...tab.columns,
                            { id, key: id, name: columnName.trim(), type: columnType }
                          ]
                        }
                      : candidate
                  )
                })
                setColumnName('')
              }}
            >
              Add column
            </Button>
            <Input
              type="file"
              accept=".csv,text/csv"
              aria-label="Import CSV as a new tab"
              className="max-w-xs"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (!file) return
                void file
                  .text()
                  .then((text) => {
                    const [headers, ...values] = parseCsv(text)
                    if (!headers?.length) throw new Error('CSV is empty')
                    const columns = headers.map((name, index) => ({
                      id: crypto.randomUUID(),
                      key: `column-${index}`,
                      name: name || `Column ${index + 1}`,
                      type: 'text' as const
                    }))
                    const imported = {
                      id: crypto.randomUUID(),
                      name: file.name.replace(/\.csv$/i, ''),
                      role: 'table' as const,
                      columns,
                      rows: values.map((row) => ({
                        id: crypto.randomUUID(),
                        cells: Object.fromEntries(
                          columns.map((column, index) => [column.id, { value: row[index] ?? '' }])
                        )
                      }))
                    }
                    change({ ...document, tabs: [...document.tabs, imported] })
                    setTabId(imported.id)
                  })
                  .catch((error) => setError(String(error)))
                event.target.value = ''
              }}
            />
          </div>
          <div className="min-h-0 flex-1">
            <SpreadsheetGrid
              onSelectionChange={(selection) => {
                assistantSelection.current = selection
              }}
              label={tab.name}
              columns={tab.columns.map((column) => ({
                id: column.id,
                label: column.name,
                type: column.type
              }))}
              rows={rows}
              sort={sort}
              onSort={(columnId) =>
                setSort((current) => ({
                  columnId,
                  direction:
                    current?.columnId === columnId && current.direction === 'asc' ? 'desc' : 'asc'
                }))
              }
              onCommit={commit}
              onDeleteRow={(rowId) =>
                change({
                  ...document,
                  tabs: document.tabs.map((candidate) =>
                    candidate.id === tab.id
                      ? { ...tab, rows: tab.rows.filter((row) => row.id !== rowId) }
                      : candidate
                  )
                })
              }
              onPaste={(rowId, columnId, values) => {
                try {
                  const rowIndex = tab.rows.findIndex((row) => row.id === rowId),
                    columnIndex = tab.columns.findIndex((column) => column.id === columnId)
                  const nextRows = structuredClone(tab.rows)
                  for (const [offset, valuesRow] of values.entries()) {
                    const targetRow = nextRows[rowIndex + offset] ?? newRow()
                    for (const [columnOffset, value] of valuesRow.entries()) {
                      const column = tab.columns[columnIndex + columnOffset]
                      if (column) targetRow.cells[column.id] = parseSheetCell(value, column)
                    }
                    nextRows[rowIndex + offset] = targetRow
                  }
                  change({
                    ...document,
                    tabs: document.tabs.map((candidate) =>
                      candidate.id === tab.id ? { ...tab, rows: nextRows } : candidate
                    )
                  })
                } catch (error) {
                  setError(String(error))
                }
              }}
            />
          </div>
        </>
      ) : null}
    </section>
  )
}
