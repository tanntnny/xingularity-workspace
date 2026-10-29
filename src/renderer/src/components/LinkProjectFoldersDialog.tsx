import { useEffect, useState, type ReactElement } from 'react'
import type {
  LinkedFolderApplyOutcome,
  LinkedFolderApplyScanInput,
  LinkedFolderScanReport
} from '../../../shared/linkedFolders'
import {
  approvalsFromSelection,
  initialFolderSelection,
  isFolderChosenElsewhere,
  linkedFolderMatchLabel,
  toggleFolderChoice,
  type FolderSelection
} from '../lib/linkedFolderReview'
import { Badge } from '@xingular/ui/ui/badge'
import { Button } from '@xingular/ui/ui/button'
import { Checkbox } from '@xingular/ui/ui/checkbox'
import {
  Dialog,
  DialogActionButton,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogShell,
  DialogShellFooter,
  DialogShellHeader
} from '@xingular/ui/ui/dialog'
import { Check, Loader2 } from '@xingular/ui/ui/icons'
import { WorkspaceTextFade } from '@xingular/ui/ui/workspace-text-fade'

export interface LinkProjectFoldersDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onChooseFolder: () => Promise<string | null>
  onScan: (root: string) => Promise<LinkedFolderScanReport>
  onApply: (input: LinkedFolderApplyScanInput) => Promise<LinkedFolderApplyOutcome[]>
}

export function LinkProjectFoldersDialog({
  open,
  onOpenChange,
  onChooseFolder,
  onScan,
  onApply
}: LinkProjectFoldersDialogProps): ReactElement {
  const [root, setRoot] = useState<string | null>(null)
  const [report, setReport] = useState<LinkedFolderScanReport | null>(null)
  const [selection, setSelection] = useState<FolderSelection>({})
  const [busy, setBusy] = useState<'scan' | 'apply' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [outcomes, setOutcomes] = useState<LinkedFolderApplyOutcome[] | null>(null)

  useEffect(() => {
    if (!open) return
    setRoot(null)
    setReport(null)
    setSelection({})
    setBusy(null)
    setError(null)
    setOutcomes(null)
  }, [open])

  const approvals = approvalsFromSelection(selection)
  const projectNames = new Map(report?.proposals.map((item) => [item.projectId, item.projectName]))

  const chooseAndScan = async (): Promise<void> => {
    setError(null)
    setBusy('scan')
    try {
      const chosen = await onChooseFolder()
      if (!chosen) return
      const next = await onScan(chosen)
      setRoot(chosen)
      setReport(next)
      setSelection(initialFolderSelection(next))
      setOutcomes(null)
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : String(scanError))
    } finally {
      setBusy(null)
    }
  }

  const apply = async (): Promise<void> => {
    if (!root || approvals.length === 0) return
    setError(null)
    setBusy('apply')
    try {
      setOutcomes(await onApply({ root, approvals }))
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : String(applyError))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-2xl"
        data-testid="link-project-folders-dialog"
        showCloseButton={false}
      >
        <DialogShell>
          <DialogShellHeader
            context="Project Resources"
            title="Link project folders"
            closeLabel="Close link project folders"
            onClose={() => onOpenChange(false)}
          />
          <DialogBody className="max-h-[70vh] space-y-4 overflow-y-auto">
            <DialogDescription>
              Choose the folder that holds your projects. Xingular proposes a folder for each
              project that has none on this computer, and writes nothing until you confirm. Each
              linked folder gets <code>.xingular/project.json</code> and a <code>.gitignore</code>{' '}
              that ignores it, so apps started there can find the project. The path stays on this
              computer.
            </DialogDescription>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void chooseAndScan()}
                data-testid="link-project-folders-choose"
              >
                {busy === 'scan' ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                {root ? 'Choose another folder' : 'Choose folder to scan'}
              </Button>
              {root ? (
                <WorkspaceTextFade
                  className="min-w-0 flex-1 text-sm text-muted-foreground"
                  title={root}
                >
                  {root}
                </WorkspaceTextFade>
              ) : null}
            </div>

            {error ? <p className="text-sm text-destructive">{error}</p> : null}

            {report && !outcomes ? (
              report.proposals.length === 0 ? (
                <p
                  className="text-sm text-muted-foreground"
                  data-testid="link-project-folders-empty"
                >
                  No folders matched the projects that still need one. Link a folder from a
                  project&apos;s Resources tab instead.
                </p>
              ) : (
                <ul className="space-y-3" data-testid="link-project-folders-proposals">
                  {report.proposals.map((proposal) => (
                    <li key={proposal.projectId} className="space-y-1.5">
                      <p className="text-sm font-medium">{proposal.projectName}</p>
                      <ul className="space-y-1">
                        {proposal.candidates.map((candidate) => {
                          const taken = Boolean(candidate.takenByProjectId)
                          const elsewhere = isFolderChosenElsewhere(
                            selection,
                            proposal.projectId,
                            candidate.folderPath
                          )
                          const checked = selection[proposal.projectId] === candidate.folderPath
                          const id = `link-folder-${proposal.projectId}-${candidate.folderPath}`
                          return (
                            <li key={candidate.folderPath} className="flex items-center gap-2">
                              <Checkbox
                                id={id}
                                checked={checked}
                                disabled={taken || (elsewhere && !checked)}
                                onCheckedChange={() =>
                                  setSelection((current) =>
                                    toggleFolderChoice(
                                      current,
                                      proposal.projectId,
                                      candidate.folderPath
                                    )
                                  )
                                }
                              />
                              <label
                                htmlFor={id}
                                className="flex min-w-0 flex-1 items-center gap-2 text-sm"
                              >
                                <WorkspaceTextFade className="min-w-0" title={candidate.folderPath}>
                                  {candidate.relativePath}
                                </WorkspaceTextFade>
                                <Badge variant="neutral" className="h-6 shrink-0 px-1.5 text-xs">
                                  {taken
                                    ? 'Linked to another project'
                                    : linkedFolderMatchLabel(candidate.match)}
                                </Badge>
                                {candidate.repos.length > 0 ? (
                                  <span className="shrink-0 text-xs text-muted-foreground">
                                    {candidate.repos.length}{' '}
                                    {candidate.repos.length === 1 ? 'repo' : 'repos'}
                                  </span>
                                ) : null}
                              </label>
                            </li>
                          )
                        })}
                      </ul>
                    </li>
                  ))}
                </ul>
              )
            ) : null}

            {report?.truncated && !outcomes ? (
              <p className="text-xs text-muted-foreground">
                The folder is large, so only part of it was scanned. Choose a narrower folder to see
                everything.
              </p>
            ) : null}

            {outcomes ? (
              <ul className="space-y-1" data-testid="link-project-folders-results">
                {outcomes.map((outcome) => (
                  <li
                    key={`${outcome.projectId}:${outcome.folderPath}`}
                    className="flex items-baseline gap-2 text-sm"
                  >
                    <span className="font-medium">
                      {projectNames.get(outcome.projectId) ?? outcome.projectId}
                    </span>
                    <span
                      className={
                        outcome.result === 'failed' ? 'text-destructive' : 'text-muted-foreground'
                      }
                    >
                      {outcome.result === 'failed'
                        ? (outcome.message ?? 'Could not link')
                        : outcome.result === 'unchanged'
                          ? 'Already linked'
                          : outcome.result === 'relinked'
                            ? 'Linked on this computer'
                            : 'Linked'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </DialogBody>
          <DialogShellFooter>
            {outcomes ? (
              <DialogActionButton
                type="button"
                icon={<Check />}
                label="Done"
                tone="accent"
                onClick={() => onOpenChange(false)}
              />
            ) : (
              <DialogActionButton
                type="button"
                icon={busy === 'apply' ? <Loader2 className="animate-spin" /> : <Check />}
                label={
                  approvals.length === 0
                    ? 'Link folders'
                    : `Link ${approvals.length} ${approvals.length === 1 ? 'folder' : 'folders'}`
                }
                tone="accent"
                disabled={busy !== null || approvals.length === 0}
                onClick={() => void apply()}
                data-testid="link-project-folders-apply"
              />
            )}
          </DialogShellFooter>
        </DialogShell>
      </DialogContent>
    </Dialog>
  )
}
