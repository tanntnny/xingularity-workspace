import { useEffect, useState, type ReactElement } from 'react'
import { Button } from '@xingular/ui/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@xingular/ui/ui/select'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@xingular/ui/ui/alert-dialog'
import { useAppPlatform } from '../../platform'
import { SettingsRow, SettingsSection } from '../settings'
import type { AssistantPreferences } from '../../../../shared/assistant'

export function WorkspaceAssistantSettings(): ReactElement | null {
  const { api } = useAppPlatform()
  const [retention, setRetention] = useState<AssistantPreferences['retentionDays']>(30)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let disposed = false
    void api?.assistant
      ?.preferences()
      .then((value) => {
        if (!disposed) setRetention(value.retentionDays)
      })
      .catch((error) => {
        if (!disposed) setError(String(error))
      })
    return () => {
      disposed = true
    }
  }, [api])
  if (!api?.assistant) return null
  return (
    <SettingsSection
      heading="Workspace Assistant"
      headingId="settings-workspace-assistant-heading"
      description="Get answers and review drafts beside your objects. The assistant reads only attached context; insertion stays under your control."
    >
      <SettingsRow
        label="Model and provider"
        description="The Assistant uses the Mistral credential below. Choose a model in its composer; your choice is remembered for this vault. Attached content is sent to that provider."
      />
      <SettingsRow
        label="Conversation retention"
        description="Remove older conversations and their local execution records when history is opened. This does not change Docs, Sheets, Drawings, or your provider’s retention policy."
      >
        <Select
          value={String(retention)}
          disabled={busy}
          onValueChange={(value) => {
            setBusy(true)
            void api.assistant
              .updatePreferences({
                retentionDays: Number(value) as AssistantPreferences['retentionDays']
              })
              .then((result) => {
                setRetention(result.retentionDays)
                setError('')
              })
              .catch((error) => setError(String(error)))
              .finally(() => setBusy(false))
          }}
        >
          <SelectTrigger aria-label="Assistant conversation retention">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[
              [7, '7 days'],
              [30, '30 days'],
              [90, '90 days'],
              [0, 'Until I delete them']
            ].map(([value, label]) => (
              <SelectItem key={value} value={String(value)}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow
        label="Clear Assistant history"
        description="Delete this vault’s local conversations, attached snapshots, and execution records. Provider credentials and workspace objects stay available."
      >
        <Button variant="outline" disabled={busy} onClick={() => setConfirm(true)}>
          Clear history
        </Button>
      </SettingsRow>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      ) : null}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear Assistant history?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes local conversations and their execution records for the current vault.
              Workspace objects are preserved. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setBusy(true)
                void api.assistant
                  .clearHistory()
                  .then(() => {
                    setNotice('Assistant history cleared.')
                    setError('')
                    window.dispatchEvent(new Event('workspace-assistant-history-changed'))
                  })
                  .catch((error) => setError(String(error)))
                  .finally(() => setBusy(false))
              }}
            >
              Clear history
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  )
}
