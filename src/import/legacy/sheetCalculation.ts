import { LocaleType, Univer, type ICellData } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { FormulaDataModel, UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import '@univerjs/sheets/facade'
import '@univerjs/engine-formula/facade'
import '@univerjs/sheets-formula/facade'
import type { CellValue, SheetDocument } from '../../shared/workspaceObjects'

export type SheetCalculation = Record<string, Record<string, Record<string, CellValue>>>

export async function calculateSheet(document: SheetDocument): Promise<SheetCalculation> {
  const result: SheetCalculation = {}
  const hasFormulas = document.tabs.some((tab) =>
    tab.rows.some((row) => Object.values(row.cells).some((cell) => cell.formula))
  )
  if (!hasFormulas) return result
  const univer = new Univer({ locale: LocaleType.EN_US })
  try {
    univer.registerPlugin(UniverFormulaEnginePlugin)
    univer.registerPlugin(UniverSheetsPlugin)
    univer.registerPlugin(UniverSheetsFormulaPlugin)
    const api = FUniver.newAPI(univer)
    const workbook = api.createWorkbook({
      id: document.id,
      name: document.title,
      sheetOrder: document.tabs.map((tab) => tab.id),
      sheets: Object.fromEntries(
        document.tabs.map((tab) => [
          tab.id,
          {
            id: tab.id,
            name: tab.name,
            rowCount: Math.max(100, tab.rows.length + 1),
            columnCount: Math.max(26, tab.columns.length),
            cellData: Object.fromEntries(
              tab.rows.map((row, rowIndex) => [
                rowIndex,
                Object.fromEntries(
                  tab.columns.map((column, columnIndex) => {
                    const cell = row.cells[column.id]
                    const data: ICellData = cell?.formula
                      ? { f: cell.formula }
                      : {
                          v:
                            cell?.value === null || cell?.value === undefined
                              ? null
                              : typeof cell.value === 'object'
                                ? JSON.stringify(cell.value)
                                : cell.value
                        }
                    return [columnIndex, data]
                  })
                )
              ])
            )
          }
        ])
      )
    })
    const formula = api.getFormula()
    formula.executeCalculation()
    await formula.onCalculationResultApplied(5000)
    const formulaData = univer.__getInjector().get(FormulaDataModel)
    for (const tab of document.tabs) {
      const sheet = workbook.getSheetBySheetId(tab.id)
      result[tab.id] = {}
      for (const [index, row] of tab.rows.entries()) {
        result[tab.id][row.id] = {}
        for (const [columnIndex, column] of tab.columns.entries())
          if (row.cells[column.id]?.formula) {
            result[tab.id][row.id][column.id] = formulaData.isCircularReference(
              document.id,
              tab.id,
              index,
              columnIndex
            )
              ? '#CYCLE!'
              : (sheet?.getRange(index, columnIndex).getValue() ?? '#REF!')
          }
      }
    }
    return result
  } finally {
    univer.dispose()
  }
}
