import type { CellValue, SheetDocument } from '../../shared/workspaceObjects'

export type SheetCalculation = Record<string, Record<string, Record<string, CellValue>>>

let formulaCellsSeen = 0

/**
 * The previous app evaluated spreadsheet formulas with a full spreadsheet engine. The importer
 * reads each cell's stored value instead, which keeps that engine (about 100 MB) out of the
 * app. Formula cells are counted so the import report can say so.
 */
export async function calculateSheet(document: SheetDocument): Promise<SheetCalculation> {
  for (const tab of document.tabs) {
    for (const row of tab.rows) {
      for (const cell of Object.values(row.cells)) if (cell.formula) formulaCellsSeen += 1
    }
  }
  return {}
}

/** Returns and resets how many formula cells were skipped since the last call. */
export function takeFormulaCellCount(): number {
  const count = formulaCellsSeen
  formulaCellsSeen = 0
  return count
}
