import { describe, expect, it } from 'vitest'
import { assistantGridChange, assistantSheetSnapshot } from '../src/renderer/src/lib/assistantSheet'
import type { SheetDocument } from '../src/shared/workspaceObjects'
import type { SpreadsheetRow } from '@xingular/ui/ui/spreadsheet-grid'

const document: SheetDocument = {
  kind: 'sheet',
  version: 1,
  id: 'budget',
  title: 'Budget',
  updatedAt: '',
  tabs: [
    {
      id: 'tab',
      name: 'Costs',
      role: 'table',
      columns: [
        { id: 'item', key: 'item', name: 'Item', type: 'text' },
        { id: 'cost', key: 'cost', name: 'Cost', type: 'number' },
        { id: 'private', key: 'private', name: 'Private', type: 'text' }
      ],
      rows: [
        {
          id: 'hidden',
          cells: {
            item: { value: 'Hidden item' },
            cost: { value: 999 },
            private: { value: 'secret' }
          }
        },
        {
          id: 'visible',
          cells: {
            item: { value: 'Hosting' },
            cost: { value: 12 },
            private: { value: 'private notes' }
          }
        }
      ]
    }
  ]
}
const visible: SpreadsheetRow[] = [
  {
    id: 'visible',
    number: 2,
    cells: {
      item: { input: 'Hosting' },
      cost: { input: '12' },
      private: { input: 'private notes' }
    }
  }
]
const selection = { startRow: 'visible', endRow: 'visible', startColumn: 'cost', endColumn: 'cost' }

describe('Assistant native Sheet workflow', () => {
  it('captures only selected columns and filtered rows', () => {
    expect(assistantSheetSnapshot(document.tabs[0], visible, selection).records).toEqual([
      { Cost: '12' }
    ])
    const wholeVisible = assistantSheetSnapshot(document.tabs[0], visible, null)
    expect(wholeVisible.records).toHaveLength(1)
    expect(JSON.stringify(wholeVisible.records)).not.toContain('Hidden item')
  })

  it('replaces selected cells using stable row identities after sorting/filtering', () => {
    const next = assistantGridChange(
      document,
      'tab',
      { kind: 'grid', title: 'Cost', columns: ['Cost'], rows: [[24]] },
      visible,
      selection,
      'replace'
    )
    expect(next.tabs[0].rows[0]).toEqual(document.tabs[0].rows[0])
    expect(next.tabs[0].rows[1].cells.cost.value).toBe(24)
    expect(document.tabs[0].rows[1].cells.cost.value).toBe(12)
  })

  it('inserts typed rows and preserves formulas as formulas', () => {
    const next = assistantGridChange(
      document,
      'tab',
      {
        kind: 'grid',
        title: 'New rows',
        columns: ['Item', 'Cost'],
        rows: [['Domain', '=SUM(B1:B2)']]
      },
      visible,
      null,
      'append'
    )
    expect(next.tabs[0].rows).toHaveLength(3)
    expect(next.tabs[0].rows[2].cells.cost).toEqual({ formula: '=SUM(B1:B2)' })
  })

  it('rejects mismatched ranges, invalid types and stale selections before making changes', () => {
    const draft = {
      kind: 'grid' as const,
      title: 'Rows',
      columns: ['Cost'],
      rows: [['not a number']]
    }
    expect(() =>
      assistantGridChange(document, 'tab', draft, visible, selection, 'replace')
    ).toThrow('requires a number')
    expect(() =>
      assistantGridChange(
        document,
        'tab',
        { ...draft, rows: [[10], [20]] },
        visible,
        selection,
        'replace'
      )
    ).toThrow('dimensions')
    expect(() => assistantSheetSnapshot(document.tabs[0], [], selection)).toThrow(
      'no longer visible'
    )
  })

  it('preserves imported read-only rows and refuses protected connected fields', () => {
    const imported = structuredClone(document)
    imported.tabs[0].role = 'events'
    imported.tabs[0].columns.push({ id: 'source', key: 'source', name: 'Source', type: 'text' })
    imported.tabs[0].rows[1].cells.source = { value: 'google' }
    expect(() =>
      assistantGridChange(
        imported,
        'tab',
        { kind: 'grid', title: 'Change', columns: ['Cost'], rows: [[10]] },
        visible,
        selection,
        'replace'
      )
    ).toThrow('read-only')
    expect(() =>
      assistantGridChange(
        imported,
        'tab',
        { kind: 'grid', title: 'Change', columns: ['Source'], rows: [['google']] },
        visible,
        null,
        'append'
      )
    ).toThrow('cannot be supplied')
  })
})
