import type { CellValue, SheetCell, SheetColumn, SheetDocument, SheetTab } from './workspaceObjects'

export function parseSheetCell(text: string, column: SheetColumn): SheetCell {
  if (text.startsWith('=')) return { formula: text }
  if (!text) return { value: null }
  if (column.type === 'number') {
    const number = Number(text)
    if (!Number.isFinite(number)) throw new Error(`${column.name} requires a number`)
    return { value: number }
  }
  if (column.type === 'checkbox') {
    if (!['true', 'false', '1', '0'].includes(text.toLowerCase()))
      throw new Error(`${column.name} requires true or false`)
    return { value: text === '1' || text.toLowerCase() === 'true' }
  }
  if (column.type === 'tags')
    return {
      value: text
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
    }
  if (column.type === 'json') return { value: JSON.parse(text) as CellValue }
  return { value: text }
}

export function sheetCellText(cell: SheetCell | undefined, column?: SheetColumn): string {
  if (cell?.formula) return cell.formula
  if (cell?.value === undefined || cell.value === null) return ''
  if (column?.type === 'tags' && Array.isArray(cell.value)) return cell.value.join(', ')
  return typeof cell.value === 'object' ? JSON.stringify(cell.value) : String(cell.value)
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [],
    cell = '',
    quoted = false
  const normalized = text.replace(/^\uFEFF/, '')
  for (let index = 0; index < normalized.length; index++) {
    const character = normalized[index]
    if (quoted) {
      if (character === '"' && normalized[index + 1] === '"') {
        cell += '"'
        index++
      } else if (character === '"') quoted = false
      else cell += character
    } else if (character === '"' && !cell) quoted = true
    else if (character === ',') {
      row.push(cell)
      cell = ''
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && normalized[index + 1] === '\n') index++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += character
  }
  if (quoted) throw new Error('CSV contains an unterminated quoted field')
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

export function exportSheetCsv(tab: SheetTab): string {
  const quote = (value: string): string =>
    /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
  return [
    tab.columns.map((column) => column.name),
    ...tab.rows.map((row) =>
      tab.columns.map((column) => sheetCellText(row.cells[column.id], column))
    )
  ]
    .map((row) => row.map(quote).join(','))
    .join('\r\n')
}

export function rebaseSheetFormulas(previous: SheetDocument, next: SheetDocument): SheetDocument {
  const columnNumber = (letters: string): number =>
    Array.from(letters.toUpperCase()).reduce(
      (sum, character) => sum * 26 + character.charCodeAt(0) - 64,
      0
    ) - 1
  const columnLetters = (number: number): string => {
    let output = ''
    for (let n = number + 1; n > 0; n = Math.floor((n - 1) / 26))
      output = String.fromCharCode(65 + ((n - 1) % 26)) + output
    return output
  }
  return {
    ...next,
    tabs: next.tabs.map((tab) => ({
      ...tab,
      rows: tab.rows.map((row) => ({
        ...row,
        cells: Object.fromEntries(
          Object.entries(row.cells).map(([columnId, cell]) => {
            const priorTab = previous.tabs.find((candidate) => candidate.id === tab.id)
            const priorCell = priorTab?.rows.find((candidate) => candidate.id === row.id)?.cells[
              columnId
            ]
            if (!cell.formula || priorCell?.formula !== cell.formula) return [columnId, cell]
            const formula = cell.formula
              .split(/("(?:[^"]|"")*")/g)
              .map((part, index) =>
                index % 2
                  ? part
                  : part.replace(
                      /(?<![A-Za-z0-9_])(?:(?:'([^']+)'|([A-Za-z_][A-Za-z0-9_ ]*))!)?(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/g,
                      (
                        match,
                        quoted: string,
                        plain: string,
                        absoluteColumn: string,
                        letters: string,
                        absoluteRow: string,
                        rowNumber: string
                      ) => {
                        const source =
                          quoted || plain
                            ? previous.tabs.find(
                                (candidate) => candidate.name === (quoted || plain)
                              )
                            : priorTab
                        const target = next.tabs.find((candidate) => candidate.id === source?.id)
                        const sourceRow = source?.rows[Number(rowNumber) - 1]
                        const sourceColumn = source?.columns[columnNumber(letters)]
                        if (!sourceRow || !sourceColumn) return match
                        const newRow =
                          target?.rows.findIndex((candidate) => candidate.id === sourceRow.id) ?? -1
                        const newColumn =
                          target?.columns.findIndex(
                            (candidate) => candidate.id === sourceColumn.id
                          ) ?? -1
                        if (newRow < 0 || newColumn < 0) return '#REF!'
                        return `${quoted || plain ? `'${target!.name.replace(/'/g, "''")}'!` : ''}${absoluteColumn}${columnLetters(newColumn)}${absoluteRow}${newRow + 1}`
                      }
                    )
              )
              .join('')
            return [columnId, { ...cell, formula }]
          })
        )
      }))
    }))
  }
}
