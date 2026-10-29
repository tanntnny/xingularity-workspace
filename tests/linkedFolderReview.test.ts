import { describe, expect, it } from 'vitest'
import {
  approvalsFromSelection,
  initialFolderSelection,
  isFolderChosenElsewhere,
  toggleFolderChoice
} from '../src/renderer/src/lib/linkedFolderReview'
import type { LinkedFolderScanReport } from '../src/shared/linkedFolders'

const report: LinkedFolderScanReport = {
  root: '/p',
  scannedAt: '2026-01-01T00:00:00.000Z',
  truncated: false,
  linkedProjectIds: [],
  proposals: [
    { projectId: 'a', projectName: 'A', selectedFolderPath: '/p/A', candidates: [] },
    { projectId: 'b', projectName: 'B', selectedFolderPath: null, candidates: [] }
  ]
}

describe('linked folder review', () => {
  it('starts from the scan selection and only approves chosen folders', () => {
    const selection = initialFolderSelection(report)

    expect(selection).toEqual({ a: '/p/A', b: null })
    expect(approvalsFromSelection(selection)).toEqual([{ projectId: 'a', folderPath: '/p/A' }])
  })

  it('lets a folder be chosen for one project at a time and cleared by choosing it again', () => {
    let selection = initialFolderSelection(report)

    expect(isFolderChosenElsewhere(selection, 'b', '/p/A')).toBe(true)
    expect(toggleFolderChoice(selection, 'b', '/p/A')).toBe(selection)

    selection = toggleFolderChoice(selection, 'a', '/p/A')
    expect(selection.a).toBeNull()

    selection = toggleFolderChoice(selection, 'b', '/p/A')
    expect(selection).toEqual({ a: null, b: '/p/A' })
  })
})
