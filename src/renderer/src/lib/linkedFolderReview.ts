import type {
  LinkedFolderApproval,
  LinkedFolderMatch,
  LinkedFolderScanReport
} from '../../../shared/linkedFolders'

/** The folder chosen for each project in the review; null means "leave this project unlinked". */
export type FolderSelection = Record<string, string | null>

export function initialFolderSelection(report: LinkedFolderScanReport): FolderSelection {
  return Object.fromEntries(
    report.proposals.map((proposal) => [proposal.projectId, proposal.selectedFolderPath])
  )
}

/** One folder can belong to one project, so a folder already chosen for another project is unavailable. */
export function isFolderChosenElsewhere(
  selection: FolderSelection,
  projectId: string,
  folderPath: string
): boolean {
  return Object.entries(selection).some(
    ([otherProjectId, chosen]) => otherProjectId !== projectId && chosen === folderPath
  )
}

/** Choosing the folder again clears it. */
export function toggleFolderChoice(
  selection: FolderSelection,
  projectId: string,
  folderPath: string
): FolderSelection {
  if (selection[projectId] === folderPath) return { ...selection, [projectId]: null }
  if (isFolderChosenElsewhere(selection, projectId, folderPath)) return selection
  return { ...selection, [projectId]: folderPath }
}

export function approvalsFromSelection(selection: FolderSelection): LinkedFolderApproval[] {
  return Object.entries(selection).flatMap(([projectId, folderPath]) =>
    folderPath ? [{ projectId, folderPath }] : []
  )
}

export function linkedFolderMatchLabel(match: LinkedFolderMatch): string {
  switch (match) {
    case 'marker':
      return 'Already marked for this project'
    case 'legacy':
      return 'Attached as a local folder'
    case 'name':
      return 'Same name'
    case 'similar-name':
      return 'Similar name'
  }
}
