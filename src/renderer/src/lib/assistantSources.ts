import { ASSISTANT_MAX_SOURCE_CHARS, type AssistantSource } from '../../../shared/assistant'
import { useVaultStore } from '../state/store'

export async function assistantRevision(content: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function makeAssistantSource(
  input: Omit<AssistantSource, 'revision' | 'truncated' | 'vaultRoot'> & { vaultRoot?: string },
  revisionContent = input.content
): Promise<AssistantSource> {
  const vaultRoot = input.vaultRoot ?? useVaultStore.getState().vault?.rootPath ?? ''
  let content = input.content
  const truncated = content.length > ASSISTANT_MAX_SOURCE_CHARS
  if (truncated && (input.kind === 'sheet' || input.kind === 'view' || input.kind === 'drawing')) {
    const rows = JSON.parse(content) as unknown[]
    const selected: unknown[] = []
    let length = 2
    for (const row of rows) {
      const size = JSON.stringify(row).length + 1
      if (length + size > ASSISTANT_MAX_SOURCE_CHARS) break
      selected.push(row)
      length += size
    }
    content = JSON.stringify(selected)
  }
  const revision = await assistantRevision(revisionContent)
  if (useVaultStore.getState().vault?.rootPath !== vaultRoot)
    throw new Error('The vault changed. Reattach context before sending.')
  return {
    ...input,
    vaultRoot,
    content: content.slice(0, ASSISTANT_MAX_SOURCE_CHARS),
    revision,
    truncated
  }
}

export function assistantDrawingContent(elements: readonly unknown[]): string {
  const allowed = [
    'id',
    'type',
    'text',
    'originalText',
    'x',
    'y',
    'width',
    'height',
    'startBinding',
    'endBinding',
    'points',
    'link'
  ]
  return JSON.stringify(
    elements
      .filter(
        (element) =>
          element && typeof element === 'object' && !(element as { isDeleted?: boolean }).isDeleted
      )
      .map((element) =>
        Object.fromEntries(
          allowed
            .filter((key) => Object.hasOwn(element as object, key))
            .map((key) => [key, (element as Record<string, unknown>)[key]])
        )
      ),
    null,
    2
  )
}
